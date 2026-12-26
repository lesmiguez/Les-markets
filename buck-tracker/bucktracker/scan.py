"""Background photo sorting: one photo at a time, resumable, and never the same photo twice.

Also groups possible bucks into visits, with one track per deer so two bucks at the feeder stay two bucks.
Tracks are suggestions. Once a person decides on one it is fixed and never regrouped.
"""
import json
import math
import threading
import time
import traceback
from collections import deque

from . import enhanced, imaging, likeness, organise, vision
from .core import HAS_FILE, deer_tags, make_encounter
from .db import Op, insert, minutes_between, now, one, rows, setting, shift, track_id, transaction

KEYS = ("x", "y", "w", "h", "hx", "hy", "hw", "hh", "det", "kind", "buck", "size", "quality", "look")
BEST_FILE = """(SELECT a.id FROM assets a JOIN captures v ON v.id=a.capture_id WHERE (v.id=c.id OR v.version_of=c.id) AND a.decode_status<>'unreadable'
                ORDER BY a.width DESC, a.id LIMIT 1)"""
PENDING = f"""FROM (SELECT c.id, c.camera_id, c.ts, {BEST_FILE} asset_id FROM captures c WHERE c.version_of IS NULL AND {HAS_FILE}) p
              LEFT JOIN scans s ON s.capture_id=p.id WHERE p.asset_id IS NOT NULL AND (s.capture_id IS NULL OR s.asset_id<>p.asset_id OR s.model<>?)"""
# How alike two pictures must be to count as the same deer within one visit. Chosen on labelled visits.
SAME, SIZE_WEIGHT, BUCK_WEIGHT, PLACE_WEIGHT = -0.3, 0.05, 0.2, 0.5


class Scanner:
    def __init__(self, store, folder):
        self.store, self.folder = store, folder
        self.state, self.message, self.done, self.left, self.now = "idle", "", 0, 0, None
        self.recent, self.lock, self.thread = deque(maxlen=40), threading.Lock(), None
        self.problem = vision.problem(folder)
        self.weights = None if self.problem else vision.Weights(folder)
        if self.weights:
            self.weights.like = likeness.Likeness(store.root / "likeness.npz")
        self.stop, self.due, self.timer, self.testing = False, False, None, None
        self.enhanced = enhanced.Worker(store)

    def start(self):
        """Begin or continue, if there is anything to do. Safe to call at any time."""
        with self.lock:
            if self.problem or self.stop or (self.thread and self.thread.is_alive()):
                return
            with self.store.connect() as con:
                self.idle = setting(con, "scan_paused") == "1" or not (self.pending(con) or likeness.waiting(con, self.weights))
                if self.idle and self.weights.like.pad is not None and not self.due:
                    return
            self.done, self.state, self.message = 0, "starting", ""
            self.recent.clear()
            self.thread = threading.Thread(target=self.run, daemon=True)
            self.thread.start()

    def settle(self, wait=8):
        """Something changed that may make other visits certain or doubtful. Look again once the person has paused for a moment."""
        if self.problem or self.stop:
            return
        if self.timer:
            self.timer.cancel()
        self.due, self.timer = True, threading.Timer(wait, self.look_again)
        self.timer.daemon = True
        self.timer.start()

    def look_again(self):
        if self.thread and self.thread.is_alive():
            self.settle(5)
        else:
            self.start()

    def test(self):
        """Measure accuracy on this person's own confirmed bucks, in the background."""
        if self.problem or self.testing is not None:
            return
        self.testing = 0.0

        def go():
            try:
                self.weights.like.refresh(self.store, lambda: self.stop)
                result = organise.accuracy(self.store, self.weights, lambda share: setattr(self, "testing", round(share, 2)), lambda: self.stop)
                if result:
                    with self.store.write() as con:
                        con.execute("UPDATE settings SET value=? WHERE key='accuracy'", (json.dumps(result),))
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            finally:
                self.testing = None
        threading.Thread(target=go, daemon=True).start()

    def compare(self):
        """Enhanced recognition, when it is on. Any trouble with it is shown in Settings and never stops the sorting."""
        try:
            with self.store.connect() as con:
                if not enhanced.on(con):
                    return False
            self.state = "comparing"
            return self.enhanced.run(self.weights, lambda: self.stop)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            self.enhanced.message = f"Enhanced recognition stopped: {e}. The app's own matching is used meanwhile."
            return False

    def working(self):
        return bool(self.thread and self.thread.is_alive())

    def pause(self, paused):
        with self.store.write() as con:
            con.execute("UPDATE settings SET value=? WHERE key='scan_paused'", ("1" if paused else "0",))
        if not paused:
            if self.thread and self.state == "pausing":
                self.thread.join(30)
            self.start()
        elif self.thread and self.thread.is_alive():
            self.state = "pausing"

    def pending(self, con):
        return con.execute(f"SELECT COUNT(*) {PENDING}", (self.weights.version,)).fetchone()[0]

    def status(self):
        with self.store.connect() as con:
            paused = setting(con, "scan_paused") == "1"
            trays = {r["tray"]: r["n"] for r in rows(con, "SELECT tray, COUNT(*) n FROM scans GROUP BY 1")}
            live = bool(self.thread and self.thread.is_alive())
            left = self.left if live and self.state == "running" else 0 if self.problem else self.pending(con)
        busy = self.weights.like.busy if live and self.state == "looking closer" else None
        pace = sum(self.recent) / len(self.recent) if self.recent else None
        return {"problem": self.problem, "state": "paused" if paused and left and self.state not in ("running", "pausing") else self.state if live else "failed" if self.message else "idle", "message": self.message,
                "sorted": sum(trays.values()), "left": left, "compared": round(busy[0] / max(1, busy[1]), 3) if busy else None, "trays": trays, "seconds_left": round(pace * left) if live and pace and len(self.recent) >= 5 else None,
                "pace": round(pace, 2) if pace else None}

    def run(self):
        try:
            with self.store.write() as con:
                screen(con, self.weights)
            engine, sorted_, halted = None if self.idle else vision.Engine(self.folder), False, False
            while engine and not self.stop:
                began = time.perf_counter()
                if self.store.waiting:  # an import or a backup goes first
                    self.state = "waiting"
                    time.sleep(0.05)
                    continue
                if not self.store.maintenance.acquire(blocking=False):
                    self.state = "waiting"  # an import or a backup is using the photo store
                    self.store.maintenance.acquire()
                try:
                    with self.store.connect() as con:
                        if setting(con, "scan_paused") == "1":
                            with transaction(con):
                                group(con, self.weights)
                            halted = self.pending(con) > 0
                            break
                        if not self.left or self.state != "running":
                            self.left = self.pending(con)
                            self.state = "running"
                        # Night order per camera, so whole visits are finished together.
                        job = one(con, f"SELECT p.* {PENDING} ORDER BY p.ts IS NULL, p.camera_id, p.ts, p.id LIMIT 1", engine.version)
                        if not job:
                            if not sorted_:
                                with transaction(con):
                                    group(con, self.weights)
                                sorted_ = True
                            with transaction(con):
                                self.state = "looking closer"
                                closer = likeness.backfill(con, engine, self.store.root)
                            if closer:
                                continue
                            break
                        self.photo(con, engine, job)
                        self.done += 1
                        self.left = max(0, self.left - 1)
                        if self.done % 50 == 0:
                            with transaction(con):
                                group(con, self.weights, job)
                finally:
                    self.store.maintenance.release()
                self.recent.append(time.perf_counter() - began)
            self.due = False
            if halted:  # paused means the computer is free: nothing is learned or filed until sorting goes on
                return
            self.state = "looking closer"
            if self.weights.like.refresh(self.store, lambda: self.stop):
                self.state = "filing"
                organise.run(self.store, self.weights)  # first with what is known already, so nothing waits on the internet
                if self.compare():
                    self.state = "filing"
                    organise.run(self.store, self.weights)
        except Exception as e:  # shown in the app; everything finished so far is saved
            traceback.print_exc()
            self.message = f"Photo sorting stopped: {e}. Photos already sorted are saved."
        finally:
            self.left = 0
            self.state = "idle"

    def photo(self, con, engine, job):
        asset = one(con, "SELECT * FROM assets WHERE id=?", job["asset_id"])
        began, found, tray = time.perf_counter(), [], None
        try:
            im = imaging.load((self.store.root / asset["rel_path"]).read_bytes(), tolerant=True)[0]
            found = engine.analyse(im)
        except Exception:  # one bad file must never stop the rest
            traceback.print_exc()
            tray = "failed"
        with transaction(con):
            save(con, engine, job, found, tray, time.perf_counter() - began)


def save(con, weights, job, found, tray=None, seconds=0):
    """Store one photo's result. A sharper copy of a photo updates its animals in place, keeping any decision."""
    old = rows(con, "SELECT id, track_id, x, y, w, h FROM animals WHERE capture_id=?", job["id"])
    for a in found:
        twin = max(old, key=lambda o: vision.overlap(box(o), box(a)), default=None)
        if twin and vision.overlap(box(twin), box(a)) >= 0.5:
            old.remove(twin)
            con.execute(f"UPDATE animals SET wide=NULL, lines=NULL, {','.join(k + '=?' for k in KEYS)} WHERE id=?", [*(a.get(k) for k in KEYS), twin["id"]])
        else:
            insert(con, "animals", capture_id=job["id"], **{k: a.get(k) for k in KEYS})
    for o in old:
        if not o["track_id"] or not one(con, "SELECT id FROM tracks WHERE id=? AND fixed=1", o["track_id"]):
            con.execute("DELETE FROM animals WHERE id=?", (o["id"],))
    con.execute("INSERT OR REPLACE INTO scans VALUES (?,?,?,?,?,?)",
                (job["id"], job["asset_id"], weights.version, tray or tray_for(found, weights, setting(con, "sensitivity")), round(seconds, 3), now()))


def box(a):
    return a["x"], a["y"], a["w"], a["h"]


def tray_for(found, weights, sensitivity):
    if not found:
        return "empty"
    deer = [a["buck"] for a in found if a["kind"] == "deer"]
    if deer:
        return "buck" if max(deer) >= weights.levels["likely"] else "possible" if max(deer) >= weights.levels[sensitivity] else "deer"
    return "other" if any(a["kind"] == "other" for a in found) else "empty"


def resort(con, weights):
    """Apply a new sensitivity to photos already analysed. No photo is analysed again."""
    found, level = {}, setting(con, "sensitivity")
    for a in rows(con, "SELECT capture_id, kind, buck FROM animals"):
        found.setdefault(a["capture_id"], []).append(a)
    for s in rows(con, "SELECT capture_id, tray FROM scans WHERE tray<>'failed'"):
        tray = tray_for(found.get(s["capture_id"], []), weights, level)
        if tray != s["tray"]:
            con.execute("UPDATE scans SET tray=? WHERE capture_id=?", (tray, s["capture_id"]))
    con.execute(f"UPDATE animals SET track_id=NULL WHERE track_id IN (SELECT id FROM tracks t WHERE {LOOSE})")
    con.execute(f"DELETE FROM tracks AS t WHERE {LOOSE}")
    group(con, weights)


def relabel(con, weights, ids):
    """A person labelled these photos, so look again at the visits they belong to."""
    for i in ids:
        for t in rows(con, f"SELECT t.id FROM tracks t WHERE {LOOSE} AND t.id IN (SELECT track_id FROM animals WHERE capture_id=?)", i):
            con.execute("UPDATE animals SET track_id=NULL WHERE track_id=?", (t["id"],))
            con.execute("DELETE FROM tracks WHERE id=?", (t["id"],))
    group(con, weights)


LOOSE = "t.fixed=0 AND t.status='open' AND NOT EXISTS (SELECT 1 FROM verdicts v WHERE v.track_id=t.id) AND NOT EXISTS (SELECT 1 FROM held h WHERE h.track_id=t.id)"


# ---------- visits and tracks ----------

ANIMAL = "SELECT an.*, c.ts, c.camera_id, c.triage FROM animals an JOIN captures c ON c.id=an.capture_id"


def group(con, weights, frontier=None):
    """Put new possible bucks into visits and tracks. Only visits touched by new photos are reconsidered."""
    gap, level = int(setting(con, "encounter_gap_minutes")), weights.levels[setting(con, "sensitivity")]
    fresh = strongest(rows(con, f"""{ANIMAL} WHERE an.track_id IS NULL AND c.version_of IS NULL AND c.ts IS NOT NULL AND an.kind='deer'
        AND ((an.buck>=? AND COALESCE(c.triage,'') NOT IN ('empty','non_deer','antlerless')) OR c.triage='buck'
             OR EXISTS (SELECT 1 FROM detections d WHERE d.capture_id=c.id AND d.source NOT LIKE 'ai%'))
        AND NOT EXISTS (SELECT 1 FROM encounter_captures ec JOIN encounters e ON e.id=ec.encounter_id WHERE ec.capture_id=c.id AND e.status='dismissed')
        AND NOT EXISTS (SELECT 1 FROM animals k JOIN tracks t ON t.id=k.track_id WHERE k.capture_id=c.id AND an.buck<?)""", level, level), level)
    if frontier:  # the visit being sorted right now may not be complete yet
        fresh = [a for a in fresh if a["camera_id"] != frontier["camera_id"] or not frontier["ts"] or
                 (a["ts"] < frontier["ts"] and minutes_between(a["ts"], frontier["ts"]) > gap)]
    times = {}
    for a in fresh:
        times.setdefault(a["camera_id"], set()).add(a["ts"])
    for t in rows(con, f"SELECT t.* FROM tracks t WHERE {LOOSE}"):
        if any(shift(t["start_ts"], -60 * gap) <= ts <= shift(t["end_ts"], 60 * gap) for ts in times.get(t["camera_id"], ())):
            fresh += rows(con, f"{ANIMAL} WHERE an.track_id=?", t["id"])
            con.execute("UPDATE animals SET track_id=NULL WHERE track_id=?", (t["id"],))
            con.execute("DELETE FROM tracks WHERE id=?", (t["id"],))
    tags = {a: d for a, d in deer_tags(con, {a["capture_id"] for a in fresh}).items() if not d["source"].startswith("ai")}  # only what a person said may steer this
    for camera in times:
        visit, last = [], None
        for a in sorted((a for a in fresh if a["camera_id"] == camera), key=lambda a: (a["ts"], a["capture_id"])):
            if last and minutes_between(last, a["ts"]) > gap:
                make_tracks(con, weights, camera, visit, tags, gap)
                visit = []
            visit.append(a)
            last = a["ts"]
        make_tracks(con, weights, camera, visit, tags, gap)
    tidy(con)


def strongest(animals, level):
    """Animals over the bar. Where a person said 'buck' but nothing clears it, the most buck-like deer stands in."""
    by = {}
    for a in animals:
        by.setdefault(a["capture_id"], []).append(a)
    return [a for group_ in by.values() for a in ([a for a in group_ if a["buck"] >= level] or [max(group_, key=lambda a: a["buck"])])]


def make_tracks(con, weights, camera, animals, tags, gap):
    """One visit. Follow each deer from photo to photo, then file the visit with an encounter."""
    homes = {}
    for r in rows(con, """SELECT ec.capture_id, e.* FROM encounter_captures ec JOIN encounters e ON e.id=ec.encounter_id
                          WHERE e.status='active' AND e.camera_id=? AND e.start_ts<=? AND e.end_ts>=? ORDER BY e.start_ts, e.end_ts DESC, e.id DESC""",
                  camera, shift(animals[-1]["ts"], 60 * gap), shift(animals[0]["ts"], -60 * gap)):
        homes.setdefault(r["capture_id"], r)
    near = list({e["id"]: e for e in homes.values()}.values())

    def home(a):
        if a["capture_id"] in homes:
            return homes[a["capture_id"]]["id"]
        away = {e["id"]: 0 if e["start_ts"] <= a["ts"] <= e["end_ts"] else min(minutes_between(a["ts"], e["start_ts"]), minutes_between(a["ts"], e["end_ts"])) for e in near}
        best = min(away, key=away.get, default=None)
        return best if best and away[best] <= gap else None

    groups = {}
    for a in animals:
        groups.setdefault(home(a), []).append(a)
    for enc, members in groups.items():
        found = follow(members, weights, tags)
        likely = [t for t in found if plain(t, weights.levels["likely"]) or any(a["triage"] == "buck" or a["id"] in tags for a in t)]
        if likely:
            caps = {a["capture_id"]: a for t in likely for a in t if a["capture_id"] not in homes}
            if caps and not enc:
                with Op(con, "auto", "") as op:
                    enc = make_encounter(con, op, [{"id": c, "ts": a["ts"], "camera_id": camera} for c, a in caps.items()], "auto")
                    op.changes.clear()  # the computer's grouping is not a step in anyone's history
            elif caps:
                for c in caps:
                    insert(con, "encounter_captures", encounter_id=enc, capture_id=c)
                con.execute("UPDATE encounters SET start_ts=MIN(start_ts,?), end_ts=MAX(end_ts,?) WHERE id=?",
                            (min(a["ts"] for a in caps.values()), max(a["ts"] for a in caps.values()), enc))
        for t in found:
            track = insert(con, "tracks", id=track_id(con), camera_id=camera, encounter_id=enc, start_ts=t[0]["ts"], end_ts=t[-1]["ts"], tier="buck" if t in likely else "possible",
                           best_id=max(t, key=lambda a: a["quality"])["id"])
            con.executemany("UPDATE animals SET track_id=? WHERE id=?", [(track, a["id"]) for a in t])


def plain(animals, level):
    """Whether one deer's photos show antlers: his three most buck-like photos, on average.

    One frame of a doe with her ears up can look like a spike. On 237 hand-checked visits, asking for three set aside
    another 21 does and raccoons and not one buck (benchmark/RECOGNITION.md).
    """
    best = sorted((a["buck"] for a in animals), reverse=True)[:3]
    return sum(best) / len(best) >= level


def screen(con, weights):
    """Once: apply today's rule to visits sorted before it existed. Nothing a person or the app has named is touched,
    and a visit set aside stays in the 'unlikely deer' list, one tap from coming back. Returns how many were set aside."""
    mark = weights.version + "/plain"
    if setting(con, "screened") == mark:
        return 0
    moved = 0
    for t in rows(con, f"SELECT t.id FROM tracks t WHERE {LOOSE} AND t.tier='buck'"):
        animals = rows(con, f"{ANIMAL} WHERE an.track_id=?", t["id"])
        if not animals or plain(animals, weights.levels["likely"]) or any(a["triage"] == "buck" for a in animals):
            continue
        named = deer_tags(con, {a["capture_id"] for a in animals})
        if any(a["id"] in named for a in animals):
            continue
        con.execute("UPDATE tracks SET tier='possible' WHERE id=?", (t["id"],))
        moved += 1
    con.execute("UPDATE settings SET value=? WHERE key='screened'", (mark,))
    return moved


def follow(animals, weights, tags):
    """Join sightings of the same deer. Two animals in one photo are always two deer."""
    look = {a["id"]: weights.centre(a["look"]) for a in animals}
    found, shots = [], {}
    for a in animals:
        shots.setdefault(a["capture_id"], []).append(a)

    def alike(a, b):
        dx, dy = a["x"] + a["w"] / 2 - b["x"] - b["w"] / 2, a["y"] + a["h"] / 2 - b["y"] - b["h"] / 2
        soon = math.exp(-minutes_between(a["ts"], b["ts"])) * (1 - min(1, 3 * math.hypot(dx, dy)))
        return (sum(float(p @ q) for p, q in zip(look[a["id"]], look[b["id"]])) / 2 - SIZE_WEIGHT * min(4, abs(a["size"] - b["size"]))
                - BUCK_WEIGHT * min(5, abs(a["buck"] - b["buck"])) + PLACE_WEIGHT * soon)

    for shot in shots.values():
        pairs = []
        for a in shot:
            for n, t in enumerate(found):
                known = {tags[m["id"]]["buck_id"] for m in t if m["id"] in tags}
                mine = tags[a["id"]]["buck_id"] if a["id"] in tags else None
                if mine and known - {mine}:
                    continue  # already named as different bucks
                pairs.append((max(alike(a, m) for m in t[-4:]) + (1 if mine and mine in known else 0), a["id"], n))
        taken, used = {}, set()
        for score, a, n in sorted(pairs, reverse=True):
            if score >= SAME and a not in taken and n not in used:
                taken[a] = n
                used.add(n)
        for a in shot:
            if a["id"] in taken:
                found[taken[a["id"]]].append(a)
            else:
                found.append([a])
    return found


def tidy(con):
    """Drop automatic encounters that no longer hold a deer and that nobody has worked on."""
    empty = [r["id"] for r in rows(con, """SELECT e.id FROM encounters e WHERE e.origin='auto' AND e.status='active' AND e.notes=''
        AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.encounter_id=e.id) AND NOT EXISTS (SELECT 1 FROM detections d WHERE d.encounter_id=e.id)
        AND NOT EXISTS (SELECT 1 FROM encounter_bucks b WHERE b.encounter_id=e.id) AND NOT EXISTS (SELECT 1 FROM encounters m WHERE m.merged_into=e.id)
        AND NOT EXISTS (SELECT 1 FROM match_proposals p WHERE e.id IN (p.encounter_id, p.other_encounter_id))
        AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.encounter_id=e.id)""")]
    for e in empty:
        con.execute("DELETE FROM encounter_captures WHERE encounter_id=?", (e,))
        con.execute("DELETE FROM encounters WHERE id=?", (e,))
