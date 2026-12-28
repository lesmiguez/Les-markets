"""Every photo, deer and decision in one compact reading, and the few ways a person changes who is who.

The screens work with one unit: a deer in a photo. Its key is a number for a deer the computer found, "d12" for a
tag made by hand where it found none, and "p34" for a photo with no deer marked at all.
Each change is one step in the history, so it can always be undone.
"""
from . import identity, organise, vision
from .core import (ACTIVE, HAS_FILE, active_buck, buck_label, carried_ages, close_proposals, deer_tags, encounter_for, marks, month, set_link, verdict)
from .db import Op, UserError, get, next_number, now, one, rows, season_of
from .db import track_id as next_track

np = vision.np
VIEWS = "fsbx"  # front, side, rear (back), head down or hidden
CLEAR = 0.1  # how far ahead the best angle must be before the app states one


# ---------- reading ----------

def chunks(ids, size=500):
    ids = list(ids)
    for i in range(0, len(ids), size):
        yield ids[i:i + size]


class Angles:
    """Which way each deer faces, from the numbers stored when the photo was sorted. Nothing is analysed again."""

    def __init__(self):
        self.key, self.known = None, {}

    def read(self, con, weights):
        if weights is None or "view_w" not in weights.w:
            return {}
        if self.key != weights.version:
            self.key, self.known = weights.version, {}
        todo = [r["id"] for r in rows(con, "SELECT id FROM animals WHERE kind='deer' AND look IS NOT NULL") if r["id"] not in self.known]
        for ids in chunks(todo):
            found = rows(con, f"SELECT id, look FROM animals WHERE id IN ({marks(ids)})", *ids)
            v = np.stack([vision.unpack(r["look"]) for r in found]) - weights.w["view_mean"]
            s = v / (np.linalg.norm(v, axis=1, keepdims=True) + 1e-6) @ weights.w["view_w"].T
            lead = np.sort(s, axis=1)
            for r, best, gap in zip(found, s.argmax(1), lead[:, -1] - lead[:, -2]):
                self.known[r["id"]] = VIEWS[best] if gap >= CLEAR else ""
        return self.known


def doubts(con):
    """Photos filed under one buck that look closer to another: {(filed under, photo): looks like}."""
    out = {}
    for q in rows(con, """SELECT q.buck_id, q.from_buck_id, q.captures FROM match_proposals q JOIN bucks b ON b.id=q.buck_id AND b.status='active'
                          WHERE q.state='open' AND q.from_buck_id IS NOT NULL AND q.captures IS NOT NULL"""):
        for c in q["captures"].split(","):
            out[q["from_buck_id"], int(c)] = q["buck_id"]
    return out


def read(con, weights=None, angles=None):
    m, asked = month(con), doubts(con)
    views = angles.read(con, weights) if angles else {}
    photos = {}
    for r in rows(con, f"""SELECT COALESCE(c.version_of, c.id) id, o.ts, o.camera_id, a.sha256, a.width, a.height, a.decode_status FROM assets a
                           JOIN captures c ON c.id=a.capture_id JOIN captures o ON o.id=COALESCE(c.version_of, c.id) ORDER BY COALESCE(a.width, 0)"""):
        photos[r["id"]] = [r["ts"], r["sha256"], r["width"] or 640, r["height"] or 480, r["camera_id"], int(r["decode_status"] != "unreadable")]  # the largest copy comes last and wins
    tagged = [r["capture_id"] for r in rows(con, "SELECT DISTINCT capture_id FROM detections") if r["capture_id"] in photos]
    tags = deer_tags(con, tagged, every=True)
    found = rows(con, "SELECT id, capture_id, track_id, x, y, w, h, hx, hy, hw, hh, quality, view FROM animals WHERE kind='deer'")
    deer, seen = [], set()

    def add(key, cap, box, head, quality, view, by_hand, track, d):
        who = d["buck_id"] if d else None
        sure = 0 if not d else 1 if d["state"] == "confirmed" else 2 if d["source"].startswith("ai") else 0  # 2: filed by the app, nobody has said so
        deer.append([key, cap, box, head, quality, view, by_hand, track or 0, who or 0, sure, 0 if sure == 1 or not who else asked.get((who, cap), 0)])
    for a in found:
        if a["capture_id"] not in photos:
            continue
        seen.add(a["capture_id"])
        add(a["id"], a["capture_id"], [round(a[k], 4) for k in "xywh"], [round(a[k], 4) for k in ("hx", "hy", "hw", "hh")] if a["hw"] else 0, round(a["quality"], 2),
            a["view"] or views.get(a["id"], ""), int(bool(a["view"])), a["track_id"], tags.get(a["id"]))
    matched, later = {d["id"] for d in tags.values()}, {}
    for ids in chunks(tagged):
        for d in rows(con, f"SELECT * FROM detections WHERE capture_id IN ({marks(ids)})", *ids):
            if d["id"] not in matched and (d["buck_id"] or d["capture_id"] not in seen):
                add(f"d{d['id']}", d["capture_id"], [round(d[k], 4) for k in "xywh"] if d["w"] else 0, 0, -3, "", 0, 0, d)
                if d["skipped_at"]:
                    later[f"d{d['id']}"] = 1
    tracks = {t["id"]: ["not_buck" if t["hidden"] else t["status"], t["tier"], int(bool(t["skipped_at"])), []] for t in rows(
        con, "SELECT t.*, EXISTS (SELECT 1 FROM encounters e WHERE e.id=t.encounter_id AND e.status='dismissed') hidden FROM tracks t")}
    for v in rows(con, "SELECT track_id, buck_id FROM verdicts WHERE same=0"):
        if v["track_id"] in tracks:
            tracks[v["track_id"]][3].append(v["buck_id"])
    records, proven, away = {}, {}, {}
    for r in rows(con, "SELECT * FROM buck_seasons"):
        records.setdefault(r["buck_id"], {})[r["season"]] = r
    here = {(d[8], photos[d[1]][0][:10]) for d in deer if d[8] and photos[d[1]][0]}
    for s in rows(con, """SELECT eb.buck_id, eb.state, e.start_ts ts, NULL cap, e.id enc FROM encounter_bucks eb JOIN encounters e ON e.id=eb.encounter_id AND e.status='active'
                          WHERE eb.state<>'rejected' AND NOT EXISTS (SELECT 1 FROM detections d WHERE d.encounter_id=e.id AND d.buck_id=eb.buck_id)
                          UNION ALL SELECT d.buck_id, d.state, c.ts, c.id, d.encounter_id FROM detections d JOIN captures c ON c.id=d.capture_id WHERE d.buck_id IS NOT NULL AND c.ts IS NOT NULL"""):
        season = season_of(s["ts"], m)
        if s["state"] == "confirmed":
            proven.setdefault(s["buck_id"], set()).add(season)
        if s["cap"] not in photos and (s["buck_id"], s["ts"][:10]) not in here:  # known from the records, but the photo itself isn't on this computer
            away.setdefault(s["buck_id"], {}).setdefault(season, set()).add(s["ts"][:10])
    bucks = [{"id": b["id"], "name": b["nickname"] or b["code"], "traits": b["traits"], "notes": b["notes"], "hero": b["hero_capture_id"], "status": b["status"], "new": int(organise.unnamed(b)),
              "ages": carried_ages(records.get(b["id"], {}), sorted(proven.get(b["id"], ()))), "away": {s: sorted(d) for s, d in away.get(b["id"], {}).items()}}
             for b in rows(con, "SELECT * FROM bucks WHERE status<>'merged' ORDER BY id")]
    return {"start": m, "photos": photos, "deer": deer, "tracks": tracks, "later": later, "bucks": bucks, "records": [r for by in records.values() for r in by.values()],
            "cameras": rows(con, f"SELECT id, name FROM cameras cam WHERE EXISTS (SELECT 1 FROM captures c WHERE c.camera_id=cam.id AND {HAS_FILE}) ORDER BY name")}


def closest(con, weights, judge, store, keys):
    """Every buck he could be, most alike first, and those already ruled out."""
    its = load(con, keys)
    animals = [i for i in its if i["animal"]]
    tracks = {a["track_id"] for a in animals if a["track_id"]}
    said, beside = {}, set()
    for ids in chunks(tracks):
        for v in rows(con, f"SELECT buck_id, same FROM verdicts WHERE track_id IN ({marks(ids)})", *ids):
            said[v["buck_id"]] = min(v["same"], said.get(v["buck_id"], 1))
    own = {i["id"] for i in animals} | {r["id"] for ids in chunks(tracks) for r in rows(con, f"SELECT id FROM animals WHERE track_id IN ({marks(ids)})", *ids)}
    near = {d["buck_id"] for a, d in deer_tags(con, [i["capture_id"] for i in its]).items() if a in own}
    for a, d in deer_tags(con, [i["capture_id"] for i in its]).items():
        if a not in own:
            beside.add(d["buck_id"])
    values, margin = {}, None
    if weights and animals:
        refs, learned = judge.quick(con, weights, store)
        margin, m = learned["margin"], month(con)
        looks = [{**a, "season": season_of(a["ts"], m)} for a in animals if a["look"] and a["ts"]]
        if looks:
            mine = identity.gather(weights, looks)
            skip = {i["encounter_id"] for i in its if i["encounter_id"]}
            for b, visits in refs.items():
                values[b] = identity.score(learned["coef"], mine, {e: v for e, v in visits.items() if e not in skip})
    out = [b["id"] for b in rows(con, "SELECT id FROM bucks WHERE status='active' ORDER BY id") if said.get(b["id"]) != 0 and b["id"] not in beside]
    out.sort(key=lambda b: (b not in near, -(values.get(b) if values.get(b) is not None else -99)))
    top = sorted((v for b, v in values.items() if v is not None and b in out), reverse=True)
    sure = bool(margin is not None and top and top[0] > 0 and values.get(out[0]) == top[0] and (top[0] - top[1] if len(top) > 1 else 0) >= margin)
    return {"order": out, "sure": sure, "same_visit": [b for b in out if b in near], "ruled_out": [b for b, s in said.items() if not s], "beside": sorted(beside)}


def lookalikes(con, weights, judge, store, buck_id):
    """Other followed deer, the ones most like this buck first. Only an order to look through: nothing is filed or suggested by it."""
    active_buck(con, buck_id)
    if not weights:
        return {"order": []}
    refs, learned = judge.quick(con, weights, store)
    visits, m, by = refs.get(buck_id) or {}, month(con), {}
    if not visits:
        return {"order": []}
    for a in rows(con, """SELECT an.*, c.ts, t.encounter_id FROM animals an JOIN captures c ON c.id=an.capture_id JOIN tracks t ON t.id=an.track_id
                          WHERE t.status<>'not_buck' AND (t.tier='buck' OR t.buck_id IS NOT NULL) AND COALESCE(t.buck_id, 0)<>? AND c.ts IS NOT NULL AND an.look IS NOT NULL
                            AND t.id NOT IN (SELECT track_id FROM verdicts WHERE buck_id=? AND same=0)""", buck_id, buck_id):
        by.setdefault(a["track_id"], []).append({**a, "season": season_of(a["ts"], m)})
    values = {}
    for t, looks in by.items():
        v = identity.score(learned["coef"], identity.gather(weights, looks), {e: x for e, x in visits.items() if e != looks[0]["encounter_id"]})
        if v is not None:
            values[t] = v
    return {"order": sorted(values, key=lambda t: -values[t])}


# ---------- changing ----------

def load(con, keys):
    """The chosen deer as rows, in time order."""
    keys, out = [str(k) for k in dict.fromkeys(keys)], []
    if not keys:
        raise UserError("Choose at least one photo first.")
    try:
        split = {kind: [int(k[1:]) if kind != "a" else int(k) for k in keys if (k[0] if k[0] in "dp" else "a") == kind] for kind in "adp"}
    except (ValueError, IndexError):
        raise UserError("That photo no longer exists.") from None
    for ids in chunks(split["a"]):
        out += [{**r, "animal": True} for r in rows(con, f"""SELECT an.*, c.ts, c.camera_id, c.triaged_at, t.encounter_id FROM animals an JOIN captures c ON c.id=an.capture_id
                                                            LEFT JOIN tracks t ON t.id=an.track_id WHERE an.id IN ({marks(ids)})""", *ids)]
    for ids in chunks(split["d"]):
        out += [{**r, "animal": False, "track_id": None} for r in rows(con, f"""SELECT d.id, d.id tag, d.capture_id, d.encounter_id, c.ts, c.camera_id, c.triaged_at
                                                                               FROM detections d JOIN captures c ON c.id=d.capture_id WHERE d.id IN ({marks(ids)})""", *ids)]
    for ids in chunks(split["p"]):
        out += [{**r, "animal": False, "track_id": None, "encounter_id": None} for r in rows(con, f"""SELECT c.id, NULL tag, c.id capture_id, c.ts, c.camera_id, c.triaged_at
                                                                                                    FROM captures c WHERE c.id IN ({marks(ids)})""", *ids)]
    if len(out) != len(keys):
        raise UserError("Some of those photos have changed since this screen opened. Go back and try again.")
    return sorted(out, key=lambda i: (i["ts"] or "", i["capture_id"]))


def tag_of(con, its):
    """{position: its current tag}, read fresh."""
    tags = deer_tags(con, [i["capture_id"] for i in its], every=True)
    return {n: tags.get(i["id"]) if i["animal"] else one(con, "SELECT * FROM detections WHERE id=?", i["tag"]) if i["tag"] else None for n, i in enumerate(its)}


def carve(con, op, track, animal_ids):
    """Make some photos of one followed deer into a deer of their own. What was already ruled out stays ruled out for both."""
    t, chosen = get(con, "tracks", track, "sighting"), set(animal_ids)
    all_ = rows(con, "SELECT an.id, an.quality, c.ts FROM animals an JOIN captures c ON c.id=an.capture_id WHERE an.track_id=? ORDER BY c.ts", track)
    out, stay = [a for a in all_ if a["id"] in chosen], [a for a in all_ if a["id"] not in chosen]
    if not out or not stay:
        return track
    best = lambda items: max(items, key=lambda a: a["quality"])["id"]  # noqa: E731
    new = op.insert("tracks", id=next_track(con), camera_id=t["camera_id"], encounter_id=t["encounter_id"], start_ts=out[0]["ts"], end_ts=out[-1]["ts"], tier=t["tier"], best_id=best(out), fixed=1)
    for a in out:
        follow(con, op, a["id"], track, new)
    op.update("tracks", track, start_ts=stay[0]["ts"], end_ts=stay[-1]["ts"], best_id=best(stay), fixed=1)
    for v in rows(con, "SELECT buck_id FROM verdicts WHERE track_id=? AND same=0", track):
        verdict(con, op, new, v["buck_id"], 0)
    return new


def follow(con, op, animal, old, new):
    con.execute("UPDATE animals SET track_id=? WHERE id=?", (new, animal))
    op.changes.append({"table": "animals", "id": animal, "before": {"track_id": old}, "after": {"track_id": new}})


def deer_groups(con, op, its, together=None):
    """One track per deer and visit for the chosen photos, split off from photos of him that weren't chosen.

    `together` names a buck: photos left behind that are already his stay in the same track.
    """
    by, out = {}, []
    for i in its:
        if i["animal"]:
            by.setdefault(i["track_id"], []).append(i)
    for t, members in by.items():
        if t is None:
            for a in members:
                if a["ts"]:
                    new = op.insert("tracks", id=next_track(con), camera_id=a["camera_id"], encounter_id=None, start_ts=a["ts"], end_ts=a["ts"], tier="buck", best_id=a["id"], fixed=1)
                    follow(con, op, a["id"], None, new)
                    out.append(new)
            continue
        ids = {a["id"] for a in members}
        rest = [r for r in rows(con, "SELECT id, capture_id FROM animals WHERE track_id=?", t) if r["id"] not in ids]
        if rest and together:
            tags = deer_tags(con, [r["capture_id"] for r in rest])
            if all(r["id"] in tags and tags[r["id"]]["buck_id"] == together for r in rest):
                rest = []
        out.append(carve(con, op, t, ids) if rest else t)
    return out


def leave(con, op, encounter, buck, caps):
    """After photos were taken away from a buck: close a visit with nothing left in it, and stop using those photos to represent him."""
    if encounter and not one(con, "SELECT id FROM detections WHERE encounter_id=? AND buck_id=?", encounter, buck):
        link = one(con, "SELECT * FROM encounter_bucks WHERE encounter_id=? AND buck_id=? AND state<>'rejected'", encounter, buck)
        if link:
            op.update("encounter_bucks", link["id"], state="rejected", source="human", rationale=(link["rationale"] + " His photos were moved.").strip(), updated_at=now())
    caps = {c for c in caps if not one(con, "SELECT id FROM detections WHERE capture_id=? AND buck_id=?", c, buck)}
    if get(con, "bucks", buck)["hero_capture_id"] in caps:
        op.update("bucks", buck, hero_capture_id=None)
    for r in rows(con, "SELECT * FROM buck_seasons WHERE buck_id=?", buck):
        gone = {k: None for k in ("front_capture_id", "side_capture_id") if r[k] in caps}
        if gone:
            op.update("buck_seasons", r["id"], **gone)


def settle_doubts(con, op, its, tracks, buck_id):
    """Close "may be another buck" questions that these answers settle, and remember a refused one."""
    caps = {i["capture_id"] for i in its}
    for p in rows(con, "SELECT * FROM match_proposals WHERE state='open' AND from_buck_id IS NOT NULL AND captures IS NOT NULL"):
        own = {int(c) for c in p["captures"].split(",")}
        if not own & caps:
            continue
        if buck_id and buck_id != p["buck_id"]:
            for t in tracks:
                if one(con, f"SELECT id FROM animals WHERE track_id=? AND capture_id IN ({marks(own)})", t, *own):
                    verdict(con, op, t, p["buck_id"], 0)
        if not one(con, f"SELECT id FROM detections WHERE buck_id=? AND state='probable' AND capture_id IN ({marks(own)})", p["from_buck_id"], *own):
            op.update("match_proposals", p["id"], state="accepted" if buck_id == p["buck_id"] else "rejected", decided_at=now())


def photos_n(its):
    n = len({i["capture_id"] for i in its})
    return f"{n} photo{'s' * (n != 1)}"


def new_name(con, name, but=0):
    name = " ".join(str(name or "").split())[:60]
    if not name:
        raise UserError("Give him a name first.")
    if one(con, "SELECT id FROM bucks WHERE nickname=? COLLATE NOCASE AND status<>'merged' AND id<>?", name, but):
        raise UserError(f"You already have a buck called {name}. Choose a different name, or pick him from the list.")
    return name


def assign(con, keys, buck_id=None, state="probable", name=None, maybe=()):
    """These photos show this buck. `maybe` are further photos of the same deer that nobody has confirmed; they are filed as probable."""
    if state not in ACTIVE:
        raise UserError("Choose confirmed or probable.")
    its, more = load(con, keys) if keys else [], load(con, maybe) if maybe else []
    if not its and not more:
        raise UserError("Choose at least one photo first.")
    if name is None:
        who = buck_label(active_buck(con, buck_id))
    else:
        who = new_name(con, name)
    everything = its + more
    if len({i["capture_id"] for i in everything}) < len(everything):
        raise UserError(f"Two of the deer you chose are in the same photo, so they can't both be {who}. Leave one out.")
    if any(not i["ts"] for i in everything):
        raise UserError("One of these photos has no date. Open it, choose Details and add the date first.")
    verb = "Confirmed" if state == "confirmed" else "Filed as probable:"
    with Op(con, "assign", f"{verb} {who} in {photos_n(its or more)}" + (f", and {photos_n(more)} as probable" if its and more else ""), buck_id) as op:
        if name is not None:
            buck_id = op.buck_id = op.insert("bucks", code=f"B-{next_number(con, 'next_buck_number'):03d}", nickname=who, created_at=now())
        old = {}
        for group, how in ((its, state), (more, "probable")):
            for was in tag(con, op, group, buck_id, how, who) if group else ():
                old.setdefault(was[0], set()).update(was[1])
        moved = {b: caps for (b, _), caps in old.items() if b != buck_id}
        tracks = deer_groups(con, op, everything, buck_id)
        for t in tracks:
            settled = {"status": "buck", "buck_id": buck_id, "tier": "buck", "fixed": 1, "skipped_at": None}
            if any(get(con, "tracks", t)[k] != v for k, v in settled.items()):  # a new time alone would stand in the way of undoing earlier answers
                op.update("tracks", t, **settled, decided_at=now())
            verdict(con, op, t, buck_id, 1)
            for b in moved:  # he was filed under someone else and a person moved him: that is a rejected match too
                if one(con, f"SELECT id FROM animals WHERE track_id=? AND capture_id IN ({marks(moved[b])})", t, *moved[b]):
                    verdict(con, op, t, b, 0)
        for (b, enc), caps in old.items():
            if b != buck_id:
                leave(con, op, enc, b, caps)
        settle_doubts(con, op, everything, tracks, buck_id)
    return buck_id


def tag(con, op, its, buck_id, state, who):
    """Write the tags. Returns [((previous buck, visit), photos)] for photos that were filed under somebody else."""
    tags, left, visits = tag_of(con, its), {}, set()
    for n, i in enumerate(its):
        mine, here = tags[n], rows(con, "SELECT * FROM detections WHERE capture_id=?", i["capture_id"])
        for d in here:
            if d["buck_id"] != buck_id or (mine and d["id"] == mine["id"]):
                continue
            if d["state"] == "confirmed":
                raise UserError(f"You already confirmed {who} as another deer in one of these photos ({i['ts'][:16].replace('T', ' ')}). Correct that one first.")
            if not mine and not d["w"]:
                mine = d  # an older tag that never said which deer was meant
            else:
                op.update("detections", d["id"], buck_id=None, state="unassigned", source="human")
        if not mine:
            mine = next((d for d in here if d["buck_id"] is None and not d["w"]), None)
        if mine and mine["buck_id"] == buck_id and mine["state"] == "confirmed" and state == "probable":
            continue  # never weaken what a person already confirmed
        enc = next((e for e in ((mine or {}).get("encounter_id"), i["encounter_id"]) if e and get(con, "encounters", e)["status"] == "active"), None)
        enc = enc or encounter_for(con, op, {"id": i["capture_id"], "ts": i["ts"], "camera_id": i["camera_id"]}, buck_id)
        if not one(con, "SELECT id FROM encounter_captures WHERE encounter_id=? AND capture_id=?", enc, i["capture_id"]):
            e = get(con, "encounters", enc)
            op.insert("encounter_captures", encounter_id=enc, capture_id=i["capture_id"], is_reference=0)
            op.update("encounters", enc, start_ts=min(e["start_ts"], i["ts"]), end_ts=max(e["end_ts"], i["ts"]))
        values = {"buck_id": buck_id, "state": state, "encounter_id": enc, "source": "human", "skipped_at": None}
        if i["animal"]:
            values.update({k: i[k] for k in "xywh"})
        if mine:
            op.update("detections", mine["id"], **values)
            if mine["buck_id"]:
                left.setdefault((mine["buck_id"], mine["encounter_id"]), set()).add(i["capture_id"])
        else:
            op.insert("detections", capture_id=i["capture_id"], created_at=now(), **values)
        op.update("captures", i["capture_id"], triage="buck", triaged_at=i["triaged_at"] or now())
        visits.add(enc)
    for enc in visits:
        link = one(con, "SELECT state FROM encounter_bucks WHERE encounter_id=? AND buck_id=?", enc, buck_id)
        sure = state == "confirmed" or (link and link["state"] == "confirmed")
        set_link(con, op, enc, buck_id, "confirmed" if sure else "probable")
        close_proposals(con, op, enc, buck_id, state)
    return list(left.items())


def untag(con, op, its, only=None, delete=False):
    """Take names off these photos (or only one buck's name)."""
    left = {}
    for n, d in tag_of(con, its).items():
        if not d or (only and d["buck_id"] != only):
            continue
        if delete:
            op.delete("detections", d["id"])
        else:
            op.update("detections", d["id"], buck_id=None, state="unassigned", source="human")
        if d["buck_id"]:
            left.setdefault((d["buck_id"], d["encounter_id"]), set()).add(d["capture_id"])
    for (b, enc), caps in left.items():
        leave(con, op, enc, b, caps)
    return left


def rule_out(con, keys, buck_id):
    """No, this is not him. Kept as a rejected match: he isn't offered for this deer again, and suggestions learn from it."""
    its, who = load(con, keys), buck_label(active_buck(con, buck_id))
    with Op(con, "rejected", f"Ruled out {who} for {photos_n(its)}", buck_id) as op:
        untag(con, op, its, buck_id)
        tracks = deer_groups(con, op, its)
        if not one(con, "SELECT id FROM detections WHERE buck_id=? AND source NOT LIKE 'ai%'", buck_id):  # a profile only the app has filled: he is not the deer in those visits
            for o in rows(con, """SELECT DISTINCT an.track_id FROM detections d JOIN animals an ON an.capture_id=d.capture_id AND ABS(an.x-d.x)<0.02 AND ABS(an.y-d.y)<0.02
                                  WHERE d.buck_id=? AND an.track_id IS NOT NULL""", buck_id):
                part(con, op, tracks, [o["track_id"]])
        for t in tracks:
            verdict(con, op, t, buck_id, 0)
            if get(con, "tracks", t)["buck_id"] == buck_id:
                op.update("tracks", t, status="open", buck_id=None, tier="buck", fixed=1, decided_at=now())
            op.update("tracks", t, fixed=1)
        settle_doubts(con, op, its, tracks, None)


def apart(con, keys, others):
    """Two visits a person says are different deer. They are never proposed as one buck again, and matching learns from it."""
    its, rest = load(con, keys), load(con, others)
    with Op(con, "rejected", f"Kept {photos_n(its)} apart from {photos_n(rest)} of another deer") as op:
        one_, two = deer_groups(con, op, its), deer_groups(con, op, rest)
        for t in {*one_, *two}:
            if not get(con, "tracks", t)["fixed"]:
                op.update("tracks", t, fixed=1)
        part(con, op, one_, two)


def part(con, op, one_, two):
    for a, b in {(min(a, b), max(a, b)) for a in one_ for b in two if a != b}:
        if not one(con, "SELECT id FROM apart WHERE track_id=? AND other_id=?", a, b):
            op.insert("apart", track_id=a, other_id=b, at=now())


def set_aside(con, keys, how):
    """skip: ask me later. unsure: a buck, but nobody can say who. not_buck: leave him out. open: ask me again."""
    if how not in ("skip", "unsure", "not_buck", "open"):
        raise UserError("Unknown choice.")
    its = load(con, keys)
    said = {"skip": "Skipped for now", "unsure": "Set aside as not sure", "not_buck": "Marked not a buck", "open": "Put back in the queue"}[how]
    with Op(con, "label", f"{said}: {photos_n(its)}") as op:
        if how in ("skip", "open"):
            for i in its:
                if not i["animal"] and i["tag"]:
                    op.update("detections", i["tag"], skipped_at=now() if how == "skip" else None)
            for t in {i["track_id"] for i in its if i["track_id"]}:
                op.update("tracks", t, skipped_at=now() if how == "skip" else None, fixed=1, **({"status": "open"} if how == "open" and get(con, "tracks", t)["status"] == "unsure" else {}))
            return
        was = untag(con, op, its, delete=how == "not_buck")
        chosen = [i for i in its if i["track_id"] or how == "unsure"]
        tracks = deer_groups(con, op, chosen)
        for t in tracks:
            op.update("tracks", t, status=how, buck_id=None, fixed=1, decided_at=now(), skipped_at=None, **({"tier": "buck"} if how == "unsure" else {}))
        if how == "not_buck":
            for (b, _), caps in was.items():
                for t in tracks:
                    if one(con, f"SELECT id FROM animals WHERE track_id=? AND capture_id IN ({marks(caps)})", t, *caps):
                        verdict(con, op, t, b, 0)
        for i in its:
            if not i["animal"] and how == "unsure":
                if i["tag"]:
                    op.update("detections", i["tag"], skipped_at=now())
                else:
                    op.insert("detections", capture_id=i["capture_id"], state="unassigned", source="human", created_at=now(), skipped_at=now())
        settle_doubts(con, op, its, tracks, None)


def promote(con, keys, rest=()):
    """Someone looked through unlikely deer: these have antlers, the others don't."""
    with Op(con, "label", f"Looked through {len(set(map(str, keys)) | set(map(str, rest)))} unlikely deer") as op:
        for i in load(con, keys) if keys else ():
            if i["track_id"]:
                op.update("tracks", i["track_id"], tier="buck", status="open", fixed=1)
        for i in load(con, rest) if rest else ():
            if i["track_id"] and get(con, "tracks", i["track_id"])["status"] == "open":
                op.update("tracks", i["track_id"], status="not_buck", fixed=1, decided_at=now())


def set_view(con, key, view):
    if view not in tuple(VIEWS) + (None,):
        raise UserError("Unknown choice.")
    i = load(con, [key])[0]
    if not i["animal"]:
        raise UserError("The app hasn't found a deer in this photo, so it can't be given an angle.")
    with Op(con, "correct", "Corrected which way a deer is facing") as op:
        op.update("animals", i["id"], view=view)


def rename(con, buck_id, name, key=None):
    """`key` is the photo a person was looking at when they first named a buck the app had found: from then on that photo is him by definition."""
    b = active_buck(con, buck_id)
    name = new_name(con, name, buck_id)
    if organise.unnamed(b) and key is not None:
        its = load(con, [key])
        d = tag_of(con, its)[0]
        if not d or d["buck_id"] != buck_id:
            raise UserError("That photo is no longer in this group. Go back and try again.")
        with Op(con, "assign", f"Named {b['nickname']} {name}", buck_id) as op:
            op.update("bucks", buck_id, nickname=name, hero_capture_id=b["hero_capture_id"] or its[0]["capture_id"])
            tag(con, op, its, buck_id, "confirmed", name)
        return
    with Op(con, "edit", f"Renamed {buck_label(b)} to {name}", buck_id) as op:
        op.update("bucks", buck_id, nickname=name)
