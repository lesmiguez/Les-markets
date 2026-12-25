"""Who is this buck? Ranked suggestions with reasons, decisions, and learning from those decisions.

Nothing here names a buck by itself. Suggestions start out as "not sure" and only become a recommendation
after they have proved themselves on this person's own confirmed sightings, tested visit by visit.
"""
import logging
import threading

from . import vision
from .likeness import LARGE
from .core import ACTIVE, active_buck, assign_track, buck_label, deer_tags, human_gap, marks, month, photos, set_link, tidy_link, track_animals, verdict
from .db import Op, UserError, get, minutes_between, now, rows, season_label, season_of
from .db import track_id as next_track

np = vision.np
# Weight of: antler and head match, rack-size difference, different season, constant. Starting point before any decisions, fitted on labelled visits.
START = (1.28, -0.51, -0.6, -1.6)
ENOUGH, PROVEN = 12, 0.9  # visits needed, and share that must be right, before anything is recommended
RECENT = 120  # the newest confirmed visits are plenty to weigh the evidence with; comparing still uses all of them
PAUSE = 8  # seconds without a new answer before the evidence is weighed again in the background
SHARP = 1000  # photos narrower than this are worth fetching in full resolution


# ---------- evidence ----------

def references(con, weights):
    """Every photo tagged with an active buck, as {buck: {encounter: evidence}}."""
    caps = [r["capture_id"] for r in rows(con, "SELECT DISTINCT d.capture_id FROM detections d JOIN bucks b ON b.id=d.buck_id AND b.status='active'")]
    tags, out, m = deer_tags(con, caps), {}, month(con)
    for i in range(0, len(tags), 500):
        for a in rows(con, f"SELECT an.*, c.ts FROM animals an JOIN captures c ON c.id=an.capture_id WHERE an.id IN ({marks(list(tags)[i:i + 500])})", *list(tags)[i:i + 500]):
            d = tags[a["id"]]
            if a["ts"] and a["look"]:
                out.setdefault(d["buck_id"], {}).setdefault(d["encounter_id"], []).append({**a, "state": d["state"], "season": season_of(a["ts"], m)})
    return {b: {e: gather(weights, items) for e, items in visits.items()} for b, visits in out.items()}


def gather(weights, animals):
    """The clearest few pictures of one deer in one visit, ready to compare."""
    top = sorted(animals, key=lambda a: -a["quality"])[:8]
    looks = [weights.centre(a["look"]) for a in top]
    return {"body": np.stack([v[0] for v in looks]), "head": np.stack([v[1] for v in looks]), "size": float(np.median([a["size"] for a in top])),
            "ids": [a["id"] for a in top], "caps": {a["capture_id"] for a in animals}, "like": weights.like, "season": top[0].get("season"), "confirmed": any(a.get("state") == "confirmed" for a in top), "best": top[0]["capture_id"], "ts": top[0]["ts"]}


def closeness(a, b):
    """Features comparing two sightings from different visits."""
    def match(k):
        sims = np.sort((a[k] @ b[k].T).ravel())[::-1]
        return float(sims[:3].mean())
    near = a["like"].between(a["ids"], b["ids"]) if a["like"] else None
    if near is None:  # no antler detail yet: the whole head and body say roughly the same thing, less precisely
        near = 3.66 * match("head") + 0.23 * match("body") - 0.44
    other = float(a["season"] != b["season"])
    return np.array([near, min(4.0, abs(a["size"] - b["size"])) * (1 - other), other, 1.0])


def score(coef, mine, visits, skip=None):
    """The strongest agreement with any earlier visit of a buck, softened by the runner-up. None if there is nothing to compare."""
    s = sorted((float(closeness(mine, v) @ coef) for e, v in visits.items() if e != skip), reverse=True)[:2]
    return sum(s) / len(s) if s else None


def learn(con, weights, refs=None):
    """Re-weigh the evidence using confirmed and rejected matches, then test it honestly.

    The test hides a whole visit at a time, so near-identical photos of one visit can never answer for each other.
    """
    refs = references(con, weights) if refs is None else refs
    proven = {b: {e: v for e, v in visits.items() if v["confirmed"]} for b, visits in refs.items()}
    proven = {b: v for b, v in proven.items() if v}
    pairs = []  # (visit, visit, features, same buck?)
    newest = {(b, e) for _, b, e in sorted(((v["ts"], b, e) for b, visits in proven.items() for e, v in visits.items()), reverse=True)[:RECENT]}
    total = sum(len(v) for v in proven.values())
    proven = {b: kept for b, visits in proven.items() if (kept := {e: v for e, v in visits.items() if (b, e) in newest})}
    flat = [(b, e, v) for b, visits in proven.items() for e, v in visits.items()]
    for i, (b, e, v) in enumerate(flat):
        pairs += [((e, f), closeness(v, w), float(b == c)) for c, f, w in flat[:i] if e != f]
    for r in rows(con, """SELECT v.buck_id, t.id, t.encounter_id FROM verdicts v JOIN tracks t ON t.id=v.track_id WHERE v.same=0 ORDER BY v.at DESC LIMIT ?""", RECENT):
        mine = sighting(con, weights, r["id"])
        if mine:
            pairs += [((r["encounter_id"], e), closeness(mine, v), 0.0) for e, v in proven.get(r["buck_id"], {}).items() if e != r["encounter_id"]]
    for r in rows(con, "SELECT track_id, other_id FROM apart ORDER BY at DESC LIMIT ?", RECENT):  # deer a person kept apart
        a, b = sighting(con, weights, r["track_id"]), sighting(con, weights, r["other_id"])
        if a and b:
            pairs.append(((f"t{r['track_id']}", f"t{r['other_id']}"), closeness(a, b), 0.0))
    tested = []
    for b, e, v in flat:
        if len(proven[b]) < 2 or len(proven) < 2:
            continue  # nothing else of this buck to recognise him by
        coef = fit([p for p in pairs if e not in p[0]])
        ranked = sorted(((score(coef, v, visits, e), c) for c, visits in proven.items() if score(coef, v, visits, e) is not None), reverse=True)
        tested.append((ranked[0][0] - ranked[1][0] if len(ranked) > 1 else 0, ranked[0][1] == b, b in [c for _, c in ranked[:3]]))
    tested.sort(reverse=True)
    margin, right = None, 0
    for n, (gap, ok, _) in enumerate(tested, 1):  # the widest lead at which suggestions have been right nine times in ten
        right += ok
        if n >= ENOUGH and right / n >= PROVEN:
            margin = gap
    return {"coef": fit(pairs), "margin": margin, "tested": len(tested), "first": sum(t[1] for t in tested), "top3": sum(t[2] for t in tested), "bucks": len(proven),
            "yes": total, "no": con.execute("SELECT COUNT(*) FROM verdicts WHERE same=0").fetchone()[0], "needed": ENOUGH}


def fit(pairs):
    """Small logistic regression that starts from START and moves only as far as the decisions justify."""
    coef = np.array(START)
    if len({p[2] for p in pairs}) < 2:
        return coef
    X, y = np.stack([p[1] for p in pairs]), np.array([p[2] for p in pairs])
    weight = np.full(len(y), min(len(y), 200) / len(y))
    w = coef.copy()
    for _ in range(12):
        p = 1 / (1 + np.exp(-np.clip(X @ w, -30, 30)))
        grad = X.T @ (weight * (p - y)) + 4.0 * (w - coef)
        w -= np.linalg.solve((X * (weight * p * (1 - p))[:, None]).T @ X + 4.0 * np.eye(len(w)), grad)
    return w


def sighting(con, weights, track_id):
    m = month(con)
    found = [{**a, "season": season_of(a["ts"], m)} for a in rows(con, "SELECT an.*, c.ts FROM animals an JOIN captures c ON c.id=an.capture_id WHERE an.track_id=? AND an.look IS NOT NULL", track_id)]
    return gather(weights, found) if found else None


class Judge:
    """Keeps the learned state between requests and refreshes it after any decision."""

    def __init__(self):
        self.key = self.refs = self.learned = None
        self.seen, self.current, self.latest, self.timer = None, None, None, None

    @staticmethod
    def stamp(con, weights):
        return con.execute("SELECT MAX(id), (SELECT COUNT(*) FROM scans), (SELECT MAX(at) FROM scans) FROM audit_log").fetchone()[:], weights.version

    def ready(self, con, weights):
        key = self.stamp(con, weights)
        if key != self.key:
            self.refs = references(con, weights)
            self.learned, self.key = learn(con, weights, self.refs), key
            self.latest = self.learned
        return self.refs, self.learned

    def quick(self, con, weights, store):
        """For the screen a person is waiting on: every answer counts for comparing at once, and is weighed in the background after a pause."""
        key = self.stamp(con, weights)
        if key != self.seen:
            self.current, self.seen = references(con, weights), key
            if self.timer:
                self.timer.cancel()
            self.timer = threading.Timer(PAUSE if self.latest else 0, self.weigh, (weights, store, self.current))
            self.timer.daemon = True
            self.timer.start()
        return self.current, self.latest or {"coef": np.array(START), "margin": None}

    def weigh(self, weights, store, refs):
        try:
            with store.connect() as con:
                self.latest = learn(con, weights, refs)
        except Exception:  # noqa: BLE001 - suggestions simply keep their last weighing
            logging.getLogger(__name__).exception("Could not weigh the answers")


def rack(size):
    return "large" if size > LARGE else "small" if size < -LARGE else None


def suggest(con, weights, judge, t):
    """Up to three profiles worth comparing, best first, plus whether the evidence is good enough to recommend one."""
    refs, learned = judge.ready(con, weights)
    mine = sighting(con, weights, t["id"])
    bucks = {b["id"]: b for b in rows(con, "SELECT * FROM bucks WHERE status='active'")}
    said = {v["buck_id"]: v["same"] for v in rows(con, "SELECT * FROM verdicts WHERE track_id=?", t["id"])}
    caps = [r["capture_id"] for r in rows(con, "SELECT capture_id FROM animals WHERE track_id=?", t["id"])]
    own = {r["id"] for r in rows(con, "SELECT id FROM animals WHERE track_id=?", t["id"])}
    tags = deer_tags(con, caps)
    named = {d["buck_id"]: d for a, d in tags.items() if a in own}
    beside = {d["buck_id"] for a, d in tags.items() if a not in own}
    pending = {r["buck_id"]: r for r in rows(con, "SELECT * FROM match_proposals WHERE encounter_id=? AND buck_id IS NOT NULL AND state='open'", t["encounter_id"] or 0)
               if not r["captures"] or set(map(int, r["captures"].split(","))) & set(caps)}
    out = []
    for b, buck in bucks.items():
        if b in beside or said.get(b) == 0:
            continue
        visits = refs.get(b, {})
        value = score(learned["coef"], mine, visits, t["encounter_id"]) if mine else None
        why, against = [], []
        if b in named:
            why.append(f"{'Confirmed by you' if named[b]['state'] == 'confirmed' else 'Listed as probable'} in this visit already.")
        if b in pending:
            why.append(f"Possible match to check: {pending[b]['rationale']}")
        same = {e: v for e, v in visits.items() if e != t["encounter_id"] and v["season"] == mine["season"]} if mine else {}
        if same:
            size = float(np.median([v["size"] for v in same.values()]))
            here, there = rack(mine["size"]), rack(size)
            if here and here == there:
                why.append(f"Both racks look {here}.")
            elif here and there:
                against.append(f"The rack here looks {here}; his looks {there} this season.")
            near = min(same.values(), key=lambda v: minutes_between(v["ts"], mine["ts"]))
            why.append(f"Seen {human_gap(minutes_between(near['ts'], mine['ts']))} {'earlier' if near['ts'] < mine['ts'] else 'later'} the same season.")
        elif visits and mine:
            near = min(visits.values(), key=lambda v: abs(v["season"] - mine["season"]))
            if near["season"] != mine["season"]:
                why.append(f"Only seen in {season_label(near['season'])}. Antlers regrow, so compare face, body and frame style.")
        if visits and not any(v["confirmed"] for v in visits.values()):
            against.append("None of his photos are confirmed yet.")
        rank = (b in named) * 100 + (b in pending) * 50 + (value if value is not None else -20)
        out.append({**{k: buck[k] for k in ("id", "code", "nickname", "color", "traits")}, "buck_id": b, "why": why, "against": against, "value": value, "rank": rank, "named": b in named})
    out.sort(key=lambda c: -c["rank"])
    ranked = sorted((c["value"] for c in out if c["value"] is not None), reverse=True)
    lead = ranked[0] - ranked[1] if len(ranked) > 1 else 0
    sure = bool(out and not named and not pending and learned["margin"] is not None and out[0]["value"] == (ranked or [None])[0] and ranked and ranked[0] > 0 and lead >= learned["margin"])
    top = out[:3]
    for c in top:
        c["photos"] = reference_photos(con, c["buck_id"], mine["season"] if mine else None, t["encounter_id"])
        del c["value"], c["rank"]
    return {"suggestions": top, "sure": sure, "others": [{k: c[k] for k in ("buck_id", "code", "nickname", "color")} for c in out[3:]],
            "ruled_out": [{k: bucks[b][k] for k in ("id", "code", "nickname", "color")} for b in [*beside, *(b for b, s in said.items() if not s)] if b in bucks]}


def clear_photos(con, buck_id, season=None, limit=8, skip=None):
    """His photos, clearest first, each with the box that shows him."""
    caps = rows(con, "SELECT d.capture_id, d.encounter_id, c.ts FROM detections d JOIN captures c ON c.id=d.capture_id WHERE d.buck_id=?", buck_id)
    m = month(con)
    mine = [c for c in caps if (season is None or (c["ts"] and season_of(c["ts"], m) == season)) and c["encounter_id"] != skip]
    tags = {a: d for a, d in deer_tags(con, [c["capture_id"] for c in mine]).items() if d["buck_id"] == buck_id}
    boxes = {}
    for i in range(0, len(tags), 500):
        for a in rows(con, f"SELECT * FROM animals WHERE id IN ({marks(list(tags)[i:i + 500])})", *list(tags)[i:i + 500]):
            boxes[a["capture_id"]] = a
    order = sorted((c["capture_id"] for c in mine), key=lambda c: -(boxes[c]["quality"] if c in boxes else -50))[:limit]
    out = photos(con, order)
    for p in out:
        p["focus"] = focus(boxes.get(p["id"]))
    return out


def with_focus(con, ids):
    """Photos with a box around the deer they are about: the tagged one if known, otherwise the most buck-like."""
    tags, best = deer_tags(con, ids), {}
    for a in rows(con, f"SELECT * FROM animals WHERE kind='deer' AND capture_id IN ({marks(ids)})", *ids):
        old = best.get(a["capture_id"])
        if not old or (a["id"] in tags, a["buck"]) > (old["id"] in tags, old["buck"]):
            best[a["capture_id"]] = a
    return [{**p, "focus": focus(best.get(p["id"]))} for p in photos(con, ids)]


def reference_photos(con, buck_id, season, skip):
    return (clear_photos(con, buck_id, season, 8, skip) or clear_photos(con, buck_id, None, 8, skip) or clear_photos(con, buck_id))


def focus(a):
    return {**{k: a[k] for k in ("x", "y", "w", "h", "hx", "hy", "hw", "hh")}, "quality": round(a["quality"], 2)} if a else None


# ---------- the review queue ----------

def track_list(con, where, *args, limit=60, offset=0):
    out = rows(con, f"""SELECT t.*, e.code encounter, cam.name camera, (SELECT COUNT(*) FROM animals a WHERE a.track_id=t.id) photos_n FROM tracks t
                        JOIN cameras cam ON cam.id=t.camera_id LEFT JOIN encounters e ON e.id=t.encounter_id WHERE {where} LIMIT ? OFFSET ?""", *args, limit, offset)
    best = {a["id"]: a for a in rows(con, f"SELECT * FROM animals WHERE id IN ({marks(out)})", *[t["best_id"] for t in out])}
    cover = {p["id"]: p for p in photos(con, [a["capture_id"] for a in best.values()])}
    for t in out:
        a = best.get(t["best_id"])
        t["best"] = {**cover[a["capture_id"]], "focus": focus(a)} if a else None
    return out


SHOWN = """t.best_id IS NOT NULL AND NOT (t.status='open' AND EXISTS (SELECT 1 FROM animals k JOIN detections f ON f.capture_id=k.capture_id AND f.source LIKE 'ai%'
             AND ABS(f.x-k.x)<0.02 AND ABS(f.y-k.y)<0.02 WHERE k.track_id=t.id)) AND NOT EXISTS (SELECT 1 FROM encounters d WHERE d.id=t.encounter_id AND d.status='dismissed')"""


def counts(con):
    c = {f"{r['status']}_{r['tier']}": r["n"] for r in rows(con, f"SELECT status, tier, COUNT(*) n FROM tracks t WHERE {SHOWN} GROUP BY 1, 2")}
    return {"identify": c.get("open_buck", 0), "check": c.get("open_possible", 0), "unsure": c.get("unsure_buck", 0) + c.get("unsure_possible", 0)}


def queue(con, status="open", tier=None, offset=0, limit=60):
    where, args = f"{SHOWN} AND t.status=?", [status]
    if tier:
        where, args = where + " AND t.tier=?", [status, tier]
    total = con.execute(f"SELECT COUNT(*) FROM tracks t WHERE {where}", args).fetchone()[0]
    return {"total": total, "tracks": track_list(con, where + " ORDER BY t.start_ts DESC, t.id", *args, limit=limit, offset=offset)}


def detail(con, weights, judge, track_id):
    get(con, "tracks", track_id, "sighting")
    t = track_list(con, "t.id=?", track_id)[0]
    found = {a["capture_id"]: a for a in rows(con, "SELECT * FROM animals WHERE track_id=? ORDER BY quality DESC", track_id)}
    t["photos"] = photos(con, list(found))
    for p in t["photos"]:
        p["focus"], p["animal"] = focus(found[p["id"]]), found[p["id"]]["id"]
    t["together"] = con.execute("""SELECT COUNT(DISTINCT b.track_id) FROM animals a JOIN animals b ON b.capture_id=a.capture_id AND b.track_id<>a.track_id
                                   JOIN tracks o ON o.id=b.track_id AND o.status<>'not_buck' AND o.tier='buck' WHERE a.track_id=?""", (track_id,)).fetchone()[0]
    if weights:
        t.update(suggest(con, weights, judge, t))
        t["learned"] = {k: v for k, v in judge.learned.items() if k not in ("coef", "margin")}
    return t


def decide(con, track_id, answer, buck_id=None, state="confirmed", rationale=None):
    """Record a person's answer for one deer in one visit: who he is, not him, can't tell, or not a buck."""
    t = get(con, "tracks", track_id, "sighting")
    animals = track_animals(con, track_id)
    caps = [a["capture_id"] for a in animals]
    tags = deer_tags(con, caps)
    if answer in ("buck", "not_him"):
        buck = active_buck(con, buck_id)
        who = buck_label(buck)
    if answer == "not_him":
        with Op(con, "rejected", f"Said this deer is not {who}", buck_id, t["encounter_id"]) as op:
            verdict(con, op, track_id, buck_id, 0)
            for a in animals:
                d = tags.get(a["id"])
                if d and d["buck_id"] == buck_id:
                    op.update("detections", d["id"], buck_id=None, state="unassigned", source="human")
                    tidy_link(con, op, d["encounter_id"], buck_id)
        return
    if answer in ("unsure", "not_buck"):
        with Op(con, "label", "Marked a deer as not a buck" if answer == "not_buck" else "Kept a buck as unidentified", encounter_id=t["encounter_id"]) as op:
            op.update("tracks", track_id, status=answer, buck_id=None, fixed=1, decided_at=now())
            for a in animals:
                d = tags.get(a["id"])
                if d and answer == "not_buck":
                    op.delete("detections", d["id"])
                elif d:
                    op.update("detections", d["id"], buck_id=None, state="unassigned", source="human")
                if d:
                    tidy_link(con, op, d["encounter_id"], d["buck_id"])
        return
    if answer != "buck" or state not in ACTIVE:
        raise UserError("Choose who this is first.")
    with Op(con, "assign", f"{'Confirmed' if state == 'confirmed' else 'Marked probable:'} {who} in {len(caps)} photo{'s' * (len(caps) != 1)}", buck_id, t["encounter_id"]) as op:
        assign_track(con, op, t, buck_id, state, rationale)


def not_bucks(con, track_ids):
    """Set aside several unlikely sightings at once."""
    with Op(con, "label", f"Marked {len(track_ids)} deer as not bucks") as op:
        for t in track_ids:
            if get(con, "tracks", t, "sighting")["status"] == "open":
                op.update("tracks", t, status="not_buck", fixed=1, decided_at=now())


def promote(con, track_id):
    """A person saw antlers on a 'possible': move it to the bucks to identify."""
    with Op(con, "label", "Marked a deer as a buck to identify") as op:
        op.update("tracks", track_id, tier="buck", status="open", fixed=1)


def separate(con, track_id, animal_ids):
    """Some photos in this set show a different deer."""
    t = get(con, "tracks", track_id, "sighting")
    all_ = rows(con, "SELECT an.id, an.quality, c.ts FROM animals an JOIN captures c ON c.id=an.capture_id WHERE an.track_id=? ORDER BY c.ts", track_id)
    out, stay = [a for a in all_ if a["id"] in set(animal_ids)], [a for a in all_ if a["id"] not in set(animal_ids)]
    if not out or not stay:
        raise UserError("Choose some of the photos, but not all of them.")
    if t["status"] == "buck":
        raise UserError("This deer is already identified. Undo that first, then separate the photos.")
    best = lambda items: max(items, key=lambda a: a["quality"])["id"]  # noqa: E731
    with Op(con, "split", "Separated two deer in one visit", encounter_id=t["encounter_id"]) as op:
        new = op.insert("tracks", id=next_track(con), camera_id=t["camera_id"], encounter_id=t["encounter_id"], start_ts=out[0]["ts"], end_ts=out[-1]["ts"], tier=t["tier"], best_id=best(out), fixed=1)
        for a in out:
            con.execute("UPDATE animals SET track_id=? WHERE id=?", (new, a["id"]))
            op.changes.append({"table": "animals", "id": a["id"], "before": {"track_id": track_id}, "after": {"track_id": new}})
        op.update("tracks", track_id, start_ts=stay[0]["ts"], end_ts=stay[-1]["ts"], best_id=best(stay), fixed=1)
    return new


def decide_change(con, pk, accept):
    """Settle a proposed change of identity for particular photos."""
    p = get(con, "match_proposals", pk, "suggestion")
    if p["state"] != "open":
        raise UserError("That suggestion has already been reviewed.")
    buck, caps = active_buck(con, p["buck_id"]), [int(c) for c in p["captures"].split(",")]
    tags = deer_tags(con, caps)
    tracks = {r["track_id"] for r in rows(con, f"SELECT id, track_id FROM animals WHERE capture_id IN ({marks(caps)})", *caps) if r["track_id"] and r["id"] in tags}
    n = f"{len(caps)} photo{'s' * (len(caps) != 1)}"
    with Op(con, "accept" if accept else "rejected", f"{'Moved' if accept else 'Decided against moving'} {n} to {buck_label(buck)}", p["buck_id"], p["encounter_id"]) as op:
        op.update("match_proposals", pk, state="accepted" if accept else "rejected", decided_at=now())
        for t in tracks:
            if not accept:
                verdict(con, op, t, p["buck_id"], 0)
        if accept:
            set_link(con, op, p["encounter_id"], p["buck_id"], "probable", None, p["rationale"])
            for d in rows(con, f"SELECT * FROM detections WHERE buck_id=? AND capture_id IN ({marks(caps)})", p["from_buck_id"], *caps):
                op.update("detections", d["id"], buck_id=p["buck_id"], state="probable", source="human")
                tidy_link(con, op, d["encounter_id"], p["from_buck_id"])
            old = get(con, "bucks", p["from_buck_id"])
            if old["hero_capture_id"] in caps:  # his cover photo turned out to be another buck
                op.update("bucks", old["id"], hero_capture_id=None)


# ---------- photos worth fetching in full resolution ----------

def wanted(con):
    """Small copies whose full-resolution original would help most, best use first."""
    pick = {}

    def add(cap, level, why, quality=0.0):
        if cap and cap not in pick:
            pick[cap] = {"level": level, "why": why, "quality": quality}
    for p in rows(con, "SELECT * FROM match_proposals WHERE state='open' AND pairs IS NOT NULL"):
        for c in p["pairs"].replace(";", ",").replace("|", ",").split(","):
            add(int(c), 1, "Would help settle a proposed identity change")
    for t in rows(con, """SELECT a.capture_id, a.quality, t.status FROM tracks t JOIN animals a ON a.id=t.best_id WHERE t.tier='buck' AND t.status IN ('open','unsure') AND """ + SHOWN + """
                          ORDER BY a.quality DESC"""):
        add(t["capture_id"], 2, "Clearest photo of a buck that still needs a name", t["quality"])
    m, seen = month(con), {}
    tags = deer_tags(con, [r["capture_id"] for r in rows(con, "SELECT DISTINCT capture_id FROM detections WHERE buck_id IS NOT NULL")])
    names = {b["id"]: b for b in rows(con, "SELECT id, code, nickname FROM bucks")}
    if tags:
        best = [r for i in range(0, len(tags), 500) for r in rows(con, f"""SELECT a.id, a.capture_id, a.quality, c.ts FROM animals a JOIN captures c ON c.id=a.capture_id
                WHERE a.id IN ({marks(list(tags)[i:i + 500])})""", *list(tags)[i:i + 500])]
        for a in sorted(best, key=lambda a: -a["quality"]):
            b = tags[a["id"]]["buck_id"]
            key = (b, season_of(a["ts"], m) if a["ts"] else None)
            if seen.get(key, 0) < 3:
                seen[key] = seen.get(key, 0) + 1
                pick.setdefault(a["capture_id"], {"level": 3, "why": f"One of the clearest photos of {names[b]['nickname'] or names[b]['code']} that season", "quality": a["quality"]})
    marked = {r["capture_id"]: r["state"] for r in rows(con, "SELECT * FROM downloads")}
    for c, s in marked.items():
        if s == "wanted":
            add(c, 1, "You asked for this one")
    out = []
    for p in photos(con, list(pick)):
        if p["asset"] and (p["asset"]["width"] or 0) < SHARP and marked.get(p["id"]) != "skipped":
            out.append({**p, **pick[p["id"]], "requested": marked.get(p["id"]) == "requested"})
    out.sort(key=lambda p: (p["requested"], p["level"], -p["quality"]))
    a = {}
    for i in range(0, len(out), 500):
        for r in rows(con, f"SELECT * FROM animals WHERE kind='deer' AND capture_id IN ({marks(out[i:i + 500])}) ORDER BY buck", *[p["id"] for p in out[i:i + 500]]):
            a[r["capture_id"]] = r
    for p in out:
        p["focus"] = focus(a.get(p["id"]))
    return out


def mark_download(con, ids, state):
    if state not in ("wanted", "requested", "skipped", None):
        raise UserError("Unknown choice.")
    for i in ids:
        get(con, "captures", i, "photo")
        con.execute("DELETE FROM downloads WHERE capture_id=?", (i,))
        if state:
            con.execute("INSERT INTO downloads (capture_id, state, at) VALUES (?,?,?)", (i, state, now()))


def arrived(con):
    """Join requested full-resolution files to their small copies when time and scene both agree. Anything less certain waits for a person."""
    from .core import decide_version
    from .imaging import similarity
    n = 0
    for v in rows(con, """SELECT v.id, v.capture_a, v.capture_b FROM version_links v JOIN captures a ON a.id=v.capture_a JOIN captures b ON b.id=v.capture_b AND b.ts=a.ts
                          WHERE v.state='open' AND EXISTS (SELECT 1 FROM downloads d WHERE d.state='requested' AND d.capture_id IN (a.id, b.id))"""):
        s = {r["capture_id"]: r for r in rows(con, "SELECT capture_id, signature, width FROM assets WHERE capture_id IN (?,?)", v["capture_a"], v["capture_b"])}
        if len(s) == 2:
            a, b = s[v["capture_a"]], s[v["capture_b"]]
            if (similarity(a["signature"], b["signature"]) or 0) > 0.97 and max(a["width"], b["width"]) >= 1.5 * min(a["width"], b["width"]):
                decide_version(con, v["id"], True)
                n += 1
    return n
