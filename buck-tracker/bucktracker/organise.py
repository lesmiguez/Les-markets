"""Filing by itself: which visits are certain enough to go under a buck without asking.

Every run starts again from what people have said, never from what the app filed earlier, so one mistake can't grow into the next.
Only racks large and clear enough to have a shape are filed. Each filing is marked as the app's own ("ai"), is never called
confirmed, and the whole run is one step in the history that can be taken back.
"""
import json

from . import enhanced, identity, likeness, teach, vision
from .core import deer_tags, make_encounter, month
from .db import Op, UserError, get, insert, next_number, now, one, rows, season_of, setting

np = vision.np
CERTAIN = 1.25  # how alike whole groups must be, on average, before anything is filed. On labelled visits nothing wrong was filed from a little below here up
CLEAR = 1.0  # how plainly a deer's best photos must show his antlers
AHEAD = 0.5  # how far a named buck must lead the next one
LEEWAY, DOUBT = 0.15, 3  # stay this far above pairs known to be different, once this many of them came too close
NEW = "New buck "


# ---------- deciding ----------

def visits(con, weights, every=False):
    """Every buck visit that can be compared, with who a person says he is. Nothing the app filed counts as an answer.

    `every` adds visits with too little antler to compare that already have a name.
    """
    m, by, held = month(con), {}, {r["track_id"] for r in rows(con, "SELECT track_id FROM held")}
    for a in rows(con, """SELECT an.id, an.track_id, an.capture_id, an.size, an.quality, an.x, an.y, an.w, an.h, c.ts, t.status, t.encounter_id, c.camera_id FROM animals an
                          JOIN captures c ON c.id=an.capture_id JOIN tracks t ON t.id=an.track_id WHERE t.tier='buck' AND t.status IN ('open','buck') AND c.ts IS NOT NULL
                          AND LENGTH(an.wide)>0 ORDER BY an.quality DESC, an.id"""):
        by.setdefault(a["track_id"], []).append(a)
    tags = {a: d for a, d in all_tags(con, {a["capture_id"] for v in by.values() for a in v}).items() if d["buck_id"]}
    active = {r["id"] for r in rows(con, "SELECT id FROM bucks WHERE status='active'")}
    out = []
    for t, v in by.items():
        his = [tags[a["id"]] for a in v if a["id"] in tags and not by_app(tags[a["id"]])]
        guess = {d["buck_id"] for d in his if d["source"] == "prior_catalogue" and d["state"] != "confirmed"}  # came with the photos and never checked by anyone
        said = {d["buck_id"] for d in his if d["source"] != "prior_catalogue" or d["state"] == "confirmed"}
        mine = {tags[a["id"]]["buck_id"] for a in v if a["id"] in tags and by_app(tags[a["id"]])}
        if len(said) > 1 or said - active:
            continue
        sure = any(a["id"] in tags and tags[a["id"]]["state"] == "confirmed" for a in v)
        top = v[:8]
        name = min(said) if said else min(guess) if len(guess) == 1 else 0
        out.append({"track": t, "part": name if t not in held and any(a["id"] not in tags or by_app(tags[a["id"]]) for a in v) else 0, "ids": [a["id"] for a in top], "size": float(np.median([a["size"] for a in top])), "caps": {a["capture_id"] for a in v}, "ts": min(a["ts"] for a in v),
                    "season": season_of(v[0]["ts"], m), "buck": min(said) if said else 0, "sure": sure, "guess": min(guess) if guess and not said else 0, "app": 0 if not mine else min(mine) if len(mine) == 1 else -1, "encounter": v[0]["encounter_id"], "animals": v,
                    "free": not said and not guess and t not in held and v[0]["status"] == "open" and float(np.mean([a["quality"] for a in v[:3]])) >= CLEAR})
    for n in out:
        n["compared"] = bool(n["buck"] or ((n["free"] or n["guess"]) and n["size"] > likeness.LARGE))
    return [n for n in out if n["compared"] or (every and (n["part"] or n["app"]))]


def all_tags(con, caps):
    caps, out = list(caps), {}
    for i in range(0, len(caps), 500):
        out.update(deer_tags(con, caps[i:i + 500]))
    return out


def by_app(d):
    return d["source"].startswith("ai")


def forbidden(con, nodes):
    """Everything a person said no to, including a buck taken off a whole visit."""
    no, apart = likeness.rules(con)
    refused = {(r["encounter_id"], r["buck_id"]) for r in rows(con, "SELECT encounter_id, buck_id FROM encounter_bucks WHERE state='rejected' AND source NOT LIKE 'ai%'")}
    no |= {(n["track"], b) for n in nodes for e, b in refused if n["encounter"] == e and n["buck"] != b}
    his = {n["track"]: n["buck"] for n in nodes if n["buck"]}
    return no | {(a, his[b]) for a, b in apart | {(b, a) for a, b in apart} if b in his}, apart


def bar(like, nodes, apart):
    """How sure to be. Raised when deer a person knows to be different look more alike than usual on this property."""
    seen = {}
    for n, v in enumerate(nodes):
        for c in v["caps"]:
            seen.setdefault(c, set()).add(n)
    differ = {(a, b) for g in seen.values() for a in g for b in g if a < b}
    at = {v["track"]: n for n, v in enumerate(nodes)}
    differ |= {(min(at[a], at[b]), max(at[a], at[b])) for a, b in apart if a in at and b in at}
    sure = [n for n, v in enumerate(nodes) if v["sure"]]
    differ |= {(a, b) for a in sure for b in sure if a < b and nodes[a]["buck"] != nodes[b]["buck"]}
    if not differ:
        return CERTAIN
    Z = scores(like, nodes)
    close = sorted((Z[a, b] for a, b in differ if nodes[a]["season"] == nodes[b]["season"] and Z[a, b] == Z[a, b]), reverse=True)
    return max(CERTAIN, close[DOUBT - 1] + LEEWAY) if len(close) >= DOUBT else CERTAIN


def scores(like, nodes):
    size, c = np.array([n["size"] for n in nodes]), identity.START
    return c[0] * like.table([n["ids"] for n in nodes]) + c[1] * np.minimum(4, abs(size[:, None] - size)) + c[3]


def settle(like, nodes, no, apart, level):
    """{visit: buck} for named bucks, and lists of visits that are one buck nobody has named."""
    filed, fresh = {}, []
    for season in sorted({n["season"] for n in nodes}):
        here = [n for n in nodes if n["season"] == season]
        groups = likeness.gather_up(like, here, identity.START, no, apart, level, strict=True)
        for g in groups:
            free = [n for n in g["nodes"] if n["free"]]
            if not g["buck"] and any(n["guess"] for n in g["nodes"]):
                # Names that came with the photos were never checked, and some are wrong. Where they don't agree, a person has to say.
                b = vouched(g["nodes"])
                filed.update({n["track"]: b for n in free if b and (n["track"], b) not in no})
                for n in g["nodes"]:
                    n["vouched"] = bool(b)
            elif g["buck"]:
                rivals = [n for n in here if n["buck"] and n["buck"] != g["buck"]]
                if rivals and free:  # two named bucks he could be: leave it for a person
                    mine = [n for n in g["nodes"] if n["buck"]]
                    Z = scores(like, free + mine + rivals)[:len(free)]
                    for n, z in zip(free, Z):
                        his = z[len(free):len(free) + len(mine)].mean()
                        theirs = max(np.mean([z[len(free) + len(mine) + k] for k, r in enumerate(rivals) if r["buck"] == b]) for b in {r["buck"] for r in rivals})
                        if not his - theirs < AHEAD:
                            filed[n["track"]] = g["buck"]
                else:
                    filed.update({n["track"]: g["buck"] for n in free})
            elif len(free) > 1:
                fresh.append(free)
    return filed, fresh


def vouched(group):
    """The buck an unchecked name can be trusted for here: at least two visits that look alike came with it, and none came with another."""
    names = [n["guess"] for n in group if n["guess"]]
    return names[0] if len(names) > 1 and len(set(names)) == 1 else 0


def finish(nodes, no):
    """{visit: buck} where some photos of a deer already have a name and others of the same deer, minutes apart, don't.

    Whatever a person took off a buck has been a visit of its own since, so nothing here was ever turned down. An unchecked name on a
    large rack is only carried on where the antlers back it up.
    """
    return {n["track"]: n["part"] for n in nodes if n["part"] and (n["track"], n["part"]) not in no and (n["buck"] or n["size"] <= likeness.LARGE or n.get("vouched"))}


# ---------- filing ----------

def run(store, weights):
    """Decide from a still picture of the data, then write only if nobody changed anything meanwhile."""
    like = weights.like
    if like is None or like.pad is None or not len(like.pad) or "detail_V" not in weights.w:
        return 0
    for _ in range(3):
        with store.connect() as con:
            if setting(con, "auto_file") != "1":
                return 0
            before = stamp(con)
            nodes = visits(con, weights, every=True)
            no, apart = forbidden(con, nodes)
            some = [n for n in nodes if n["compared"]]
            # Seasons where enhanced recognition has every answer it needs are decided by it. Every other season is decided as before.
            filed, fresh, done, _ = enhanced.decide(some, like, no, apart, enhanced.Book(con), enhanced.usable(con, some, store.root), scores, vouched) if some and enhanced.on(con) else ({}, [], set(), {})
        rest = [n for n in some if n["season"] not in done]
        if rest:
            more, new = settle(like, rest, no, apart, bar(like, some, apart))
            filed.update(more)
            fresh += new
        filed.update(finish(nodes, no))
        with store.write() as con:
            if stamp(con) == before:
                return write(con, nodes, filed, fresh)
    return 0


def stamp(con):
    return tuple(con.execute("SELECT (SELECT MAX(id) FROM audit_log), (SELECT COUNT(*) FROM scans), (SELECT MAX(at) FROM scans), (SELECT MAX(id) FROM tracks), (SELECT COUNT(*) FROM tracks)").fetchone())


def write(con, nodes, filed, fresh):
    """Change only what is different from last time, as one step."""
    goal, spare = dict(filed), {}
    for n in nodes:  # a group keeps the profile most of it was in before
        if n["app"] and not n["buck"]:
            spare.setdefault(n["app"], set()).add(n["track"])
    own = {b["id"] for b in rows(con, "SELECT id FROM bucks WHERE origin='ai' AND status='active'")} - {n["buck"] for n in nodes} - {n["guess"] for n in nodes} - set(filed.values())
    pairs = sorted(((len(spare[b] & {n["track"] for n in g}), -b, k) for b in spare if b in own for k, g in enumerate(fresh)), reverse=True)
    home = {}
    for n, b, k in pairs:
        if n and k not in home and -b not in home.values():
            home[k] = -b
    with Op(con, "ai", "") as op:
        for k, g in enumerate(fresh):
            if k not in home:
                home[k] = op.insert("bucks", code=f"B-{next_number(con, 'next_buck_number'):03d}", nickname=f"{NEW}{next_number(con, 'next_new_buck')}", origin="ai", identity="provisional", created_at=now())
            goal.update({n["track"]: home[k] for n in g})
        now_, moved = {n["track"]: n["app"] for n in nodes if n["app"]}, set()
        at = {n["track"]: n for n in nodes}
        for t in [t for t, b in now_.items() if goal.get(t) != b] + stray(con, at):
            clear(con, op, t, at[t]["animals"] if t in at else None)
            moved.add(t)
        for n in sorted((at[t] for t in goal), key=lambda n: n["ts"]):
            if tag(con, op, n, goal[n["track"]]):
                moved.add(n["track"])
        dissolve(con, op)
        put = [t for t in moved if t in goal]
        new, rest = [t for t in put if not at[t]["part"]], [t for t in put if at[t]["part"]]
        op.summary = " and ".join(w for w in (new and f"filed {count(len(new), 'visit')} under {count(len({goal[t] for t in new}), 'buck')}", rest and f"added the other photos of {count(len(rest), 'visit')}") if w).capitalize() if put else f"Took {count(len(moved), 'visit')} back out of a group"
        if not moved:
            op.changes = [c for c in op.changes if c["table"] == "bucks"]
            op.summary = "Tidied away an empty group"
    return len(put)


def count(n, what):
    return f"{n} {what}{'s' * (n != 1)}"


def stray(con, at):
    """Visits filed by the app that it can no longer judge: a person set them aside, said not a buck, or the photo is gone."""
    return [r["track_id"] for r in rows(con, """SELECT DISTINCT an.track_id FROM detections d JOIN animals an ON an.capture_id=d.capture_id AND ABS(an.x-d.x)<0.02 AND ABS(an.y-d.y)<0.02
                                                WHERE d.source LIKE 'ai%' AND an.track_id IS NOT NULL""") if r["track_id"] not in at]


def tag(con, op, n, buck):
    """File one visit. Photos he is already filed in are left as they are."""
    tags, changed = all_tags_every(con, n["caps"]), False
    enc = n["encounter"] if n["encounter"] and get(con, "encounters", n["encounter"])["status"] == "active" else None
    for a in sorted(n["animals"], key=lambda a: a["ts"]):
        d = tags.get(a["id"])
        if d and d["buck_id"] == buck or one(con, "SELECT id FROM detections WHERE capture_id=? AND buck_id=?", a["capture_id"], buck):
            continue
        if not enc:
            enc = make_encounter(con, op, [{"id": a["capture_id"], "ts": a["ts"], "camera_id": a["camera_id"]}], "auto")
        elif not one(con, "SELECT id FROM encounter_captures WHERE encounter_id=? AND capture_id=?", enc, a["capture_id"]):
            e = get(con, "encounters", enc)
            op.insert("encounter_captures", encounter_id=enc, capture_id=a["capture_id"], is_reference=0)
            op.update("encounters", enc, start_ts=min(e["start_ts"], a["ts"]), end_ts=max(e["end_ts"], a["ts"]))
        values = {"buck_id": buck, "state": "probable", "encounter_id": enc, **{k: a[k] for k in "xywh"}}
        if d:
            op.update("detections", d["id"], source="ai+" + d["source"], **values)  # there was a tag without a name: it gets it back if this is undone
        else:
            op.insert("detections", capture_id=a["capture_id"], source="ai", created_at=now(), **values)
        changed = True
    if changed and not one(con, "SELECT id FROM encounter_bucks WHERE encounter_id=? AND buck_id=?", enc, buck):
        op.insert("encounter_bucks", encounter_id=enc, buck_id=buck, state="probable", source="ai", rationale="", updated_at=now())
    return changed


def all_tags_every(con, caps):
    return deer_tags(con, caps, every=True)


def clear(con, op, track, animals=None):
    """Take the app's own name off one visit. What a person said is never touched."""
    caps = [r["capture_id"] for r in rows(con, "SELECT DISTINCT capture_id FROM animals WHERE track_id=?", track)]
    own = {r["id"] for r in rows(con, "SELECT id FROM animals WHERE track_id=?", track)}
    lift(con, op, [d for a, d in deer_tags(con, caps).items() if a in own and by_app(d)])


def lift(con, op, tags):
    for d in tags:
        if d["source"].startswith("ai+"):
            op.update("detections", d["id"], buck_id=None, state="unassigned", source=d["source"][3:] or "human")
        else:
            op.delete("detections", d["id"])
    for enc, buck in {(d["encounter_id"], d["buck_id"]) for d in tags}:
        if enc and not one(con, "SELECT id FROM detections WHERE encounter_id=? AND buck_id=?", enc, buck):
            link = one(con, "SELECT * FROM encounter_bucks WHERE encounter_id=? AND buck_id=? AND source='ai'", enc, buck)
            if link:
                op.delete("encounter_bucks", link["id"])
        b = get(con, "bucks", buck)
        gone = {d["capture_id"] for d in tags if d["buck_id"] == buck}
        if b["hero_capture_id"] in gone and not one(con, "SELECT id FROM detections WHERE capture_id=? AND buck_id=?", b["hero_capture_id"], buck):
            op.update("bucks", buck, hero_capture_id=None)


def dissolve(con, op):
    """Remove profiles the app made that nobody touched and that have no photos left."""
    for b in rows(con, """SELECT * FROM bucks b WHERE origin='ai' AND status='active' AND NOT EXISTS (SELECT 1 FROM detections d WHERE d.buck_id=b.id)"""):
        used = any(one(con, f"SELECT id FROM {t} WHERE {c}=?", b["id"]) for t, c in (
            ("verdicts", "buck_id"), ("buck_seasons", "buck_id"), ("encounter_bucks", "buck_id"), ("match_proposals", "buck_id"), ("match_proposals", "from_buck_id"), ("tracks", "buck_id"), ("bucks", "merged_into")))
        if not used:
            op.delete("bucks", b["id"])
        elif unnamed(b):
            op.update("bucks", b["id"], status="archived")


def unnamed(b):
    return b["origin"] == "ai" and b["nickname"].startswith(NEW)


# ---------- people taking things back ----------

def adopt(con, op, buck_id):
    """A person merged or split these profiles, which is an answer: what the app had filed there is now theirs, as probable."""
    for d in rows(con, "SELECT id FROM detections WHERE buck_id=? AND source LIKE 'ai%'", buck_id):
        op.update("detections", d["id"], source="human")
    for r in rows(con, "SELECT id FROM encounter_bucks WHERE buck_id=? AND source='ai'", buck_id):
        op.update("encounter_bucks", r["id"], source="human")


def take_back(con, audit_id=None):
    """Undo one run, or everything the app filed that nobody has confirmed. Those visits then wait for a person."""
    entry = get(con, "audit_log", audit_id, "history entry") if audit_id else None
    if entry and entry["undone_by"]:
        raise UserError("That action has already been undone.")
    tags = rows(con, "SELECT * FROM detections WHERE source LIKE 'ai%' AND buck_id IS NOT NULL")
    if entry:
        ids = {c["id"]: c["after"] for c in json.loads(entry["changes"]) if c["table"] == "detections" and c["after"]}
        tags = [d for d in tags if d["id"] in ids and ids[d["id"]].get("buck_id") == d["buck_id"]]
    if not tags and not entry:
        raise UserError("There is nothing to take back.")
    with Op(con, "undo", f"Took back {count(len({(d['encounter_id'], d['buck_id']) for d in tags}), 'visit')} the app had filed") as op:
        for t in {r["track_id"] for d in tags for r in rows(con, "SELECT track_id FROM animals WHERE capture_id=? AND ABS(x-?)<0.02 AND ABS(y-?)<0.02 AND track_id IS NOT NULL", d["capture_id"], d["x"], d["y"])}:
            if not one(con, "SELECT id FROM held WHERE track_id=?", t):
                op.insert("held", track_id=t, at=now())
        lift(con, op, tags)
        dissolve(con, op)
    if entry:
        done = getattr(op, "id", None) or insert(con, "audit_log", at=now(), action="undo", summary="Nothing was left to take back", changes="[]")
        con.execute("UPDATE audit_log SET undone_by=? WHERE id=?", (done, audit_id))


def step_back(con, entry):
    """Take the app's filings out from under a person's earlier answer, so that answer can be undone. They are worked out again afterwards."""
    bucks = {c["id"] for c in json.loads(entry["changes"]) if c["table"] == "bucks"} | {v for c in json.loads(entry["changes"]) for side in ("before", "after") for k, v in (c[side] or {}).items() if k == "buck_id" and v}
    tags = [d for d in rows(con, "SELECT * FROM detections WHERE source LIKE 'ai%' AND buck_id IS NOT NULL") if d["buck_id"] in bucks]
    if tags:
        with Op(con, "ai", "Moved its own filings out of the way of an undo") as op:
            lift(con, op, tags)
    return bool(tags)


def release(con):
    """Start filing again, including visits taken back before."""
    with Op(con, "ai", "Filing switched on again") as op:
        for r in rows(con, "SELECT id FROM held"):
            op.delete("held", r["id"])


# ---------- what it has done, and how well ----------

def summary(con):
    filed = rows(con, """SELECT d.buck_id, an.track_id, COUNT(DISTINCT d.capture_id) photos, EXISTS (SELECT 1 FROM detections o JOIN animals k ON k.capture_id=o.capture_id
                                WHERE k.track_id=an.track_id AND o.buck_id=d.buck_id AND o.source NOT LIKE 'ai%') part
                         FROM detections d JOIN animals an ON an.capture_id=d.capture_id AND ABS(an.x-d.x)<0.02 AND ABS(an.y-d.y)<0.02 WHERE d.source LIKE 'ai%' AND d.buck_id IS NOT NULL GROUP BY d.buck_id, an.track_id""")
    whole = [f for f in filed if not f["part"]]
    total = con.execute("SELECT COUNT(*) FROM tracks WHERE tier='buck' AND status<>'not_buck'").fetchone()[0]
    text = setting(con, "accuracy")
    return {"on": setting(con, "auto_file") == "1", "visits": len(whole), "photos": sum(f["photos"] for f in filed), "bucks": len({f["buck_id"] for f in whole}), "finished": len(filed) - len(whole), "total": total,
            "held": con.execute("SELECT COUNT(*) FROM held").fetchone()[0], "accuracy": json.loads(text) if text else None}


def copied(nodes):
    """Visits whose every photo was taken in the same second as a photo in another, fuller visit without being the same photo there: copies."""
    at, out = {}, set()
    for n in nodes:
        for a in n["animals"]:
            at.setdefault(a["ts"], []).append((n["track"], a["capture_id"]))
    for n in sorted(nodes, key=lambda n: (len(n["caps"]), -n["track"])):
        if all(any(t != n["track"] and t not in out and c not in n["caps"] for t, c in at[a["ts"]]) for a in n["animals"]):
            out.add(n["track"])
    return out


def accuracy(store, weights, tell=lambda share: None, stop=lambda: False):
    """An honest test on this person's own answers. Each confirmed buck in turn is forgotten completely, learning included, and must be found again.

    His photos are never part of what the app learned from, whole visits are kept together, and only confirmed answers are used to mark the result.
    """
    like = weights.like
    with store.connect() as con:
        nodes = visits(con, weights)
        no, apart = forbidden(con, nodes)
        m, tracks = month(con), {}
        for a in rows(con, """SELECT an.id, an.track_id, an.wide, an.size, an.capture_id, c.ts FROM animals an JOIN tracks t ON t.id=an.track_id JOIN captures c ON c.id=an.capture_id
                              WHERE t.tier='buck' AND t.status<>'not_buck' AND LENGTH(an.wide)>0 ORDER BY an.quality DESC, an.id"""):
            t = tracks.setdefault(a["track_id"], {"ids": [], "size": [], "season": season_of(a["ts"], m) if a["ts"] else None, "caps": set(), "wide": []})
            if len(t["ids"]) < likeness.FACE + 2:
                for k, v in (("ids", a["id"]), ("size", a["size"]), ("wide", a["wide"])):
                    t[k].append(v)
                t["caps"].add(a["capture_id"])
        sets, same, apart_sets, _ = likeness.teaching(con, tracks)
    copies = copied(nodes)  # a second copy of a photo is no test at all
    truth = {n["track"]: n["buck"] for n in nodes if n["sure"] and n["track"] not in copies}
    by = {}
    for n in nodes:
        if n["track"] in truth and n["size"] > likeness.LARGE:
            by.setdefault((n["buck"], n["season"]), []).append(n["track"])
    tests = sorted((k for k, v in by.items() if len(v) > 1), key=lambda k: (-len(by[k]), k))[:12]
    out = {"at": now(), "bucks": len({b for b, _ in tests}), "visits": 0, "filed": 0, "right": 0, "wrong": 0, "mixed": 0, "known": len(truth)}
    order = [i for t in tracks.values() for i in t["ids"]]
    where, base = {i: k for k, i in enumerate(order)}, [likeness.unpack(w) for t in tracks.values() for w in t["wide"]]
    owner = {i: k for k, t in tracks.items() for i in t["ids"]}
    for step, (buck, season) in enumerate(tests):
        if stop():
            return None
        tell(step / len(tests))
        his = set(by[buck, season]) | {t for t, b in truth.items() if b == buck}
        keep = [k for k, s in enumerate(sets) if not {owner[i] for i in s} & his]
        pos, W = {k: n for n, k in enumerate(keep)}, None
        if len(keep) >= teach.FEWEST:
            X = np.stack(base)
            W = teach.lesson(X[:, :, :-3], X[:, :, -3:-1] / (2 * likeness.SHIFT) ** 0.5, [[where[i] for i in sets[k]] for k in keep], {pos[k]: b for k, b in same.items() if k in pos},
                             {pos[k]: {pos[j] for j in v if j in pos} for k, v in apart_sets.items() if k in pos}, stop=stop)
        trial = likeness.Likeness()
        trial.ids, trial.at, trial.shapes, trial.usual = order, where, like.shapes, like.usual
        X = likeness.ready_made(base, W)
        trial.M = np.stack([likeness.compare(x, X) for x in X]).astype(np.float16)
        pad = [[where[i] for i in t["ids"]][:likeness.FACE] for t in tracks.values()]
        trial.pad = np.array([p + [-1] * (likeness.FACE - len(p)) for p in pad], int)
        # He is forgotten; everybody else keeps their name, exactly as when a buck turns up that nobody has named.
        blind = [{**n, "buck": 0, "guess": 0, "sure": False, "free": True} if n["track"] in his else {**n, "guess": 0} for n in nodes if n["season"] == season]
        rule = {(t, b) for t, b in no if t not in his}
        filed, fresh = settle(trial, blind, rule, {p for p in apart if not set(p) & his}, bar(trial, blind, set()))
        groups = [[n["track"] for n in g] for g in fresh] + [[t for t in filed if filed[t] == b] + [n["track"] for n in blind if n["buck"] == b] for b in set(filed.values())]
        out["visits"] += len(by[buck, season])
        for g in groups:
            if not his & set(g):
                continue
            out["filed"] += len(his & set(g))
            known = [truth[t] for t in g if t in truth]
            pairs = [(x == buck) + (y == buck) for i, x in enumerate(known) for y in known[:i]]
            out["right"] += pairs.count(2)
            out["wrong"] += pairs.count(1)
            out["mixed"] += 1 in pairs
    tell(1)
    return out
