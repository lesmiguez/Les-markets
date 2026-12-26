"""Domain rules: photos, encounters, bucks, seasons, matching. All edits go through Op so they can be undone."""
from .vision import overlap
from .db import (Op, UserError, get, minutes_between, next_number, now, one, rows, season_label, season_of, setting)

LEVELS = ("unrated", "low", "moderate", "high")
STRENGTH = {"rejected": 0, "probable": 1, "confirmed": 2}
ACTIVE = ("probable", "confirmed")


def marks(items):
    return ",".join("?" * len(items))


def month(con):
    return int(setting(con, "season_start_month"))


def buck_label(b):
    return f"{b['code']} “{b['nickname']}”" if b["nickname"] else b["code"]


# ---------- what the computer saw ----------

def deer_tags(con, capture_ids, track_id=None, every=False):
    """Which detected animal each existing buck tag refers to: {animal id: tag}. Unclear cases are left out. `every` adds tags that name nobody."""
    out, ids = {}, list(capture_ids)
    for i in range(0, len(ids), 500):
        q, chunk, found, tags = marks(ids[i:i + 500]), ids[i:i + 500], {}, {}
        for a in rows(con, f"SELECT id, capture_id, x, y, w, h, buck FROM animals WHERE kind='deer' AND capture_id IN ({q})", *chunk):
            found.setdefault(a["capture_id"], []).append(a)
        for d in rows(con, f"SELECT * FROM detections WHERE capture_id IN ({q}) ORDER BY x IS NULL, id", *chunk):
            tags.setdefault(d["capture_id"], []).append(d)
        for cap, own in tags.items():
            free = found.get(cap, [])
            for d in [d for d in own if d["w"]]:
                a = max(free, key=lambda a: overlap(at(a), at(d)), default=None)
                if a and overlap(at(a), at(d)) >= 0.3:
                    out[a["id"]] = d
                    free = [f for f in free if f is not a]
            loose = [d for d in own if not d["w"]]
            if len(loose) == 1 and free:
                out[max(free, key=lambda a: a["buck"])["id"]] = loose[0]
    own = {r["id"] for r in rows(con, "SELECT id FROM animals WHERE track_id=?", track_id)} if track_id else out
    return {k: d for k, d in out.items() if (every or d["buck_id"]) and k in own}


def at(a):
    return a["x"], a["y"], a["w"], a["h"]


# ---------- photos ----------

def photos(con, ids):
    """Full photo records in the order given. Linked alternate versions supply the sharpest file."""
    ids = list(dict.fromkeys(ids))
    found = {}
    for i in range(0, len(ids), 500):
        chunk = ids[i:i + 500]
        q = marks(chunk)
        for r in rows(con, f"""SELECT c.*, cam.name camera FROM captures c JOIN cameras cam ON cam.id=c.camera_id WHERE c.id IN ({q})""", *chunk):
            found[r["id"]] = {**{k: r[k] for k in ("id", "camera_id", "camera", "ts", "ts_raw", "ts_source", "ts_original", "batch_frame_id", "screening",
                                                   "triage", "triaged_at", "version_of", "temperature_f", "moon", "notes", "scene_change")},
                              "name": short_name(r["expected_name"]), "asset": None, "versions": [], "animals": []}
        for a in rows(con, f"""SELECT a.id asset_id, a.sha256, a.original_name, a.width, a.height, a.bytes, a.decode_status, a.light, a.media_type,
                                      a.capture_id, COALESCE(c.version_of, c.id) owner
                               FROM assets a JOIN captures c ON c.id=a.capture_id WHERE c.id IN ({q}) OR c.version_of IN ({q})
                               ORDER BY COALESCE(a.width,0) DESC""", *chunk, *chunk):
            a["original_name"] = short_name(a["original_name"])
            for key in {a["owner"], a["capture_id"]} & found.keys():
                p = found[key]
                p["versions"].append(a)
                p["asset"] = p["asset"] or a
                p["name"] = p["name"] or a["original_name"]
        for d in rows(con, f"""SELECT d.id, d.capture_id, d.encounter_id, d.buck_id, d.state, d.x, d.y, d.w, d.h, d.points_visible, d.note, d.source,
                                      b.code, b.nickname, b.color FROM detections d LEFT JOIN bucks b ON b.id=d.buck_id
                               WHERE d.capture_id IN ({q}) ORDER BY d.id""", *chunk):
            found[d["capture_id"]]["animals"].append(d)
    return [found[i] for i in ids if i in found]


def short_name(name):
    """Hide the long camera serial in everyday views; the full original name stays in the database."""
    if not name:
        return ""
    head, _, tail = name.partition("-")
    return f"…{head[-4:]}-{tail}" if head.isdigit() and len(head) >= 8 and tail else name


REVIEW_QUEUES = {
    "new": "c.triage IS NULL AND c.screening='never'",
    "prior": "c.triage IS NULL AND c.screening='prior_unlabelled'",
    "evidence": "c.triage IS NULL AND c.screening='prior_evidence'",
    "buck": "c.triage='buck'",
    "unclear": "c.triage='unclear'",
    "unidentified": "EXISTS (SELECT 1 FROM detections d WHERE d.capture_id=c.id AND d.buck_id IS NULL)",
    "damaged": "EXISTS (SELECT 1 FROM assets a WHERE a.capture_id=c.id AND a.decode_status<>'ok')",
    "undated": "c.ts IS NULL",
    **{f"tray_{t}": f"EXISTS (SELECT 1 FROM scans s WHERE s.capture_id=c.id AND s.tray='{t}')" for t in ("buck", "possible", "deer", "other", "empty")},
    "tray_unsorted": "NOT EXISTS (SELECT 1 FROM scans s WHERE s.capture_id=c.id AND s.tray<>'failed')",
    "done": "c.triage IS NOT NULL",
    "all": "1",
}
HAS_FILE = "EXISTS (SELECT 1 FROM assets a WHERE a.capture_id=c.id)"


def list_photos(con, queue="all", camera=None, buck=None, date_from=None, date_to=None, light=None, sort="time", offset=0, limit=120):
    where, args = [REVIEW_QUEUES.get(queue, "1"), HAS_FILE, "c.version_of IS NULL"], []
    if camera:
        where.append("c.camera_id=?")
        args.append(camera)
    if buck:
        where.append("EXISTS (SELECT 1 FROM detections d WHERE d.capture_id=c.id AND d.buck_id=?)")
        args.append(buck)
    if date_from:
        where.append("c.ts>=?")
        args.append(date_from)
    if date_to:
        where.append("c.ts<?")
        args.append(date_to + "T99")
    if light:
        where.append("EXISTS (SELECT 1 FROM assets a WHERE a.capture_id=c.id AND a.light=?)")
        args.append(light)
    order = {"time": "c.ts IS NULL, c.ts, c.id", "newest": "c.ts DESC, c.id DESC",
             "active": "c.scene_change IS NULL, c.scene_change DESC, c.ts", "quiet": "c.scene_change IS NULL, c.scene_change, c.ts"}.get(sort, "c.ts")
    sql = " AND ".join(where)
    total = con.execute(f"SELECT COUNT(*) FROM captures c WHERE {sql}", args).fetchone()[0]
    ids = [r[0] for r in con.execute(f"SELECT c.id FROM captures c WHERE {sql} ORDER BY {order} LIMIT ? OFFSET ?", [*args, limit, offset])]
    return {"total": total, "photos": photos(con, ids)}


def queue_counts(con):
    return {k: con.execute(f"SELECT COUNT(*) FROM captures c WHERE {w} AND {HAS_FILE} AND c.version_of IS NULL").fetchone()[0]
            for k, w in REVIEW_QUEUES.items()}


def triage(con, ids, label):
    if label not in ("empty", "non_deer", "antlerless", "buck", "unclear", None):
        raise UserError("Unknown label.")
    names = {"empty": "empty", "non_deer": "not a deer", "antlerless": "antlerless", "buck": "possible buck", "unclear": "unclear", None: "unlabelled"}
    with Op(con, "label", f"Marked {len(ids)} photo{'s' * (len(ids) != 1)} {names[label]}") as op:
        for i in ids:
            op.update("captures", i, triage=label, triaged_at=now() if label else None)


def edit_photo(con, pk, data):
    c = get(con, "captures", pk, "photo")
    values = {k: data[k] for k in ("notes", "moon", "temperature_f", "camera_id") if k in data}
    if "camera_id" in values:
        get(con, "cameras", values["camera_id"])
    if "ts" in data and data["ts"] != c["ts"]:
        values.update(ts=clean_ts(data["ts"]), ts_original=c["ts_original"] or c["ts"] or "unknown", ts_source="corrected by hand")
    with Op(con, "correct", f"Corrected photo details ({c['ts'] or 'undated'})") as op:
        op.update("captures", pk, **values)


def clean_ts(value):
    from datetime import datetime
    try:
        return datetime.fromisoformat(value).replace(microsecond=0, tzinfo=None).isoformat()
    except (TypeError, ValueError):
        raise UserError("Please enter a valid date and time.") from None


# ---------- encounters ----------

def new_encounter_code(con):
    return f"E-{next_number(con, 'next_encounter_number'):04d}"


def make_encounter(con, op, captures, origin="human"):
    captures = sorted(captures, key=lambda c: c["ts"])
    if not captures:
        raise UserError("Choose at least one dated photo.")
    if len({c["camera_id"] for c in captures}) > 1:
        raise UserError("An encounter can only contain photos from one camera.")
    enc = op.insert("encounters", code=new_encounter_code(con), camera_id=captures[0]["camera_id"], start_ts=captures[0]["ts"],
                    end_ts=captures[-1]["ts"], origin=origin, created_at=now())
    for c in captures:
        op.insert("encounter_captures", encounter_id=enc, capture_id=c["id"], is_reference=0)
    return enc


def load_captures(con, ids):
    ids = list(dict.fromkeys(ids))
    if not ids:
        raise UserError("Select at least one photo first.")
    found = []
    for i in range(0, len(ids), 500):
        found += rows(con, f"SELECT * FROM captures WHERE id IN ({marks(ids[i:i + 500])})", *ids[i:i + 500])
    if len(found) != len(ids):
        raise UserError("Some of those photos no longer exist.")
    return found


def create_encounter(con, ids):
    caps = load_captures(con, ids)
    if any(not c["ts"] for c in caps):
        raise UserError("Add a date to the undated photo before grouping it.")
    with Op(con, "group", f"Grouped {len(caps)} photos into an encounter") as op:
        op.encounter_id = make_encounter(con, op, caps)
    return op.encounter_id


def encounter_for(con, op, cap, buck_id):
    """Find the visit a tagged photo belongs to, extending or creating one only when needed."""
    if not cap["ts"]:
        raise UserError("This photo has no date yet. Add one in its details first.")
    current = rows(con, """SELECT e.*, eb.state FROM encounters e JOIN encounter_captures ec ON ec.encounter_id=e.id
                           LEFT JOIN encounter_bucks eb ON eb.encounter_id=e.id AND eb.buck_id=?
                           WHERE ec.capture_id=? AND e.status='active' ORDER BY COALESCE(eb.state,'z')='z', e.end_ts, e.id""", buck_id, cap["id"])
    if current:
        return current[0]["id"]
    gap = int(setting(con, "encounter_gap_minutes"))
    for e in rows(con, """SELECT e.* FROM encounters e JOIN encounter_bucks eb ON eb.encounter_id=e.id AND eb.buck_id=? AND eb.state<>'rejected'
                          WHERE e.camera_id=? AND e.status='active'""", buck_id, cap["camera_id"]):
        inside = e["start_ts"] <= cap["ts"] <= e["end_ts"]
        if inside or min(minutes_between(e["start_ts"], cap["ts"]), minutes_between(e["end_ts"], cap["ts"])) <= gap:
            op.insert("encounter_captures", encounter_id=e["id"], capture_id=cap["id"], is_reference=0)
            op.update("encounters", e["id"], start_ts=min(e["start_ts"], cap["ts"]), end_ts=max(e["end_ts"], cap["ts"]))
            return e["id"]
    return make_encounter(con, op, [cap], "tagged")


def set_link(con, op, enc, buck, state, confidence=None, rationale=None):
    """Create or update the visit-level identity link."""
    old = one(con, "SELECT * FROM encounter_bucks WHERE encounter_id=? AND buck_id=?", enc, buck)
    values = {"state": state, "source": "human", "updated_at": now()}
    if confidence:
        values["confidence"] = confidence
    if rationale is not None:
        values["rationale"] = rationale
    if old:
        if any(old[k] != v for k, v in values.items() if k != "updated_at"):
            op.update("encounter_bucks", old["id"], **values)
    else:
        op.insert("encounter_bucks", encounter_id=enc, buck_id=buck, **values)


def tidy_link(con, op, enc, buck):
    """After photos move away from a buck, drop an unconfirmed link that no longer has any evidence."""
    if not enc or not buck:
        return
    if one(con, "SELECT id FROM detections WHERE encounter_id=? AND buck_id=?", enc, buck):
        return
    link = one(con, "SELECT * FROM encounter_bucks WHERE encounter_id=? AND buck_id=? AND state='probable'", enc, buck)
    if link:
        op.update("encounter_bucks", link["id"], state="rejected", source="human", rationale=(link["rationale"] + " Evidence reassigned.").strip(), updated_at=now())


def active_buck(con, buck_id):
    b = get(con, "bucks", buck_id)
    if b["status"] == "merged":
        raise UserError(f"{b['code']} was merged into another profile. Choose that profile instead.")
    return b


def tag_photos(con, ids, buck_id, state="probable", confidence=None, rationale=None, box=None, points=None, animal_id=None):
    """Say that a buck is in these photos. buck_id None records an unidentified buck."""
    if state not in ACTIVE:
        raise UserError("Choose confirmed or probable.")
    buck = active_buck(con, buck_id) if buck_id else None
    who = buck_label(buck) if buck else "an unidentified buck"
    caps = load_captures(con, ids)
    with Op(con, "assign", f"Tagged {len(caps)} photo{'s' * (len(caps) != 1)} as {who}", buck_id) as op:
        for cap in sorted(caps, key=lambda c: c["ts"] or ""):
            values = {"buck_id": buck_id, "state": state if buck else "unassigned", "source": "human"}
            if box:
                values.update({k: max(0.0, min(1.0, float(box[k]))) for k in ("x", "y", "w", "h")})
            if points is not None:
                values["points_visible"] = points
            if rationale:
                values["note"] = rationale
            if animal_id:
                old = get(con, "detections", animal_id, "tag")
                if old["capture_id"] != cap["id"]:
                    raise UserError("That tag belongs to a different photo.")
            else:
                old = one(con, "SELECT * FROM detections WHERE capture_id=? AND buck_id=?", cap["id"], buck_id) if buck else None
            if buck:
                clash = one(con, "SELECT id FROM detections WHERE capture_id=? AND buck_id=? AND id<>?", cap["id"], buck_id, old["id"] if old else 0)
                if clash:
                    raise UserError(f"{who} is already tagged on another animal in this photo. One deer can't be in two places.")
                enc = encounter_for(con, op, cap, buck_id)
                link = one(con, "SELECT state FROM encounter_bucks WHERE encounter_id=? AND buck_id=?", enc, buck_id)
                keep = "confirmed" if link and link["state"] == "confirmed" else state
                set_link(con, op, enc, buck_id, keep, confidence, rationale)
                values["encounter_id"] = enc
            if old:
                op.update("detections", old["id"], **values)
                if old["buck_id"] != buck_id:
                    tidy_link(con, op, old["encounter_id"], old["buck_id"])
            else:
                op.insert("detections", capture_id=cap["id"], created_at=now(), **values)
            op.update("captures", cap["id"], triage="buck", triaged_at=cap["triaged_at"] or now())


def remove_animal(con, animal_id):
    d = get(con, "detections", animal_id, "tag")
    with Op(con, "untag", "Removed an animal tag from a photo", d["buck_id"], d["encounter_id"]) as op:
        op.delete("detections", animal_id)
        tidy_link(con, op, d["encounter_id"], d["buck_id"])


def set_encounter_buck(con, enc_id, buck_id, state, confidence=None, rationale=None):
    """Assign, confirm or reject a buck for a whole visit."""
    enc = get(con, "encounters", enc_id)
    if state not in STRENGTH:
        raise UserError("Choose confirmed, probable or rejected.")
    if confidence and confidence not in LEVELS:
        raise UserError("Unknown confidence level.")
    buck = active_buck(con, buck_id)
    verb = {"confirmed": "Confirmed", "probable": "Marked probable:", "rejected": "Ruled out"}[state]
    with Op(con, state, f"{verb} {buck_label(buck)} in {enc['code']}", buck_id, enc_id) as op:
        set_link(con, op, enc_id, buck_id, state, confidence, rationale)
        tags = rows(con, "SELECT * FROM detections WHERE encounter_id=?", enc_id)
        already = any(d["buck_id"] == buck_id for d in tags)  # then any unidentified deer here is some other animal
        for d in tags:
            if state == "rejected" and d["buck_id"] == buck_id:
                op.update("detections", d["id"], buck_id=None, state="unassigned", source="human")
            elif state != "rejected" and d["buck_id"] == buck_id:
                op.update("detections", d["id"], state=state, source="human")
            elif state != "rejected" and d["buck_id"] is None and not already:
                same = one(con, "SELECT id FROM detections WHERE capture_id=? AND buck_id=?", d["capture_id"], buck_id)
                if not same:
                    op.update("detections", d["id"], buck_id=buck_id, state=state, source="human")
        close_proposals(con, op, enc_id, buck_id, state)
        if state != "rejected":  # tag the rest of his photos in this visit, when it is clear which deer is meant
            open_ = rows(con, "SELECT * FROM tracks WHERE encounter_id=? AND status IN ('open','unsure')", enc_id)
            named = {t["id"]: {d["buck_id"] for d in deer_tags(con, [a["capture_id"] for a in track_animals(con, t["id"])], t["id"]).values()} for t in open_}
            his = [t for t in open_ if named[t["id"]] == {buck_id}]
            likely = [t for t in open_ if t["tier"] == "buck"]
            if not already and not his and len(likely) == 1 and not named[likely[0]["id"]]:
                his = likely
            for t in his if state == "confirmed" or not already else []:
                assign_track(con, op, t, buck_id, state)


def track_animals(con, track_id):
    return rows(con, "SELECT an.*, c.ts, c.camera_id, c.triaged_at FROM animals an JOIN captures c ON c.id=an.capture_id WHERE an.track_id=? ORDER BY c.ts, c.id", track_id)


def assign_track(con, op, t, buck_id, state, rationale=None):
    """Tag one followed deer as a buck in every photo of the visit he appears in."""
    who, animals, linked = buck_label(get(con, "bucks", buck_id)), track_animals(con, t["id"]), set()
    tags = deer_tags(con, [a["capture_id"] for a in animals])
    claimed = {d["id"] for d in tags.values()}
    home = t["encounter_id"] if t["encounter_id"] and get(con, "encounters", t["encounter_id"])["status"] == "active" else None
    for a in animals:
        here = rows(con, "SELECT * FROM detections WHERE capture_id=?", a["capture_id"])
        mine = tags.get(a["id"]) or next((d for d in here if d["buck_id"] == buck_id and d["id"] not in claimed), None)
        if any(d["buck_id"] == buck_id and (not mine or d["id"] != mine["id"]) for d in here):
            raise UserError(f"{who} is already tagged on another deer in one of these photos ({a['ts'][11:16]}). One deer can't be in two places.")
        if not mine:  # an older tag that said "some buck" without saying which animal
            mine = next((d for d in here if d["buck_id"] is None and not d["note"]), None)
        enc = home
        if enc and not one(con, "SELECT id FROM encounter_captures WHERE encounter_id=? AND capture_id=?", enc, a["capture_id"]):
            e = get(con, "encounters", enc)
            op.insert("encounter_captures", encounter_id=enc, capture_id=a["capture_id"], is_reference=0)
            op.update("encounters", enc, start_ts=min(e["start_ts"], a["ts"]), end_ts=max(e["end_ts"], a["ts"]))
        if not enc:
            enc = home = encounter_for(con, op, {"id": a["capture_id"], "ts": a["ts"], "camera_id": a["camera_id"]}, buck_id)
        values = dict(buck_id=buck_id, state=state, encounter_id=enc, source="human", **dict(zip("xywh", at(a))))
        if mine:
            op.update("detections", mine["id"], **values)
            if mine["buck_id"] != buck_id or mine["encounter_id"] != enc:
                tidy_link(con, op, mine["encounter_id"], mine["buck_id"])
        else:
            op.insert("detections", capture_id=a["capture_id"], created_at=now(), **values)
        op.update("captures", a["capture_id"], triage="buck", triaged_at=a["triaged_at"] or now())
        if enc not in linked:
            old = one(con, "SELECT state FROM encounter_bucks WHERE encounter_id=? AND buck_id=?", enc, buck_id)
            set_link(con, op, enc, buck_id, "confirmed" if old and old["state"] == "confirmed" else state, None, rationale)
            close_proposals(con, op, enc, buck_id, state)
            linked.add(enc)
    op.update("tracks", t["id"], status="buck", buck_id=buck_id, fixed=1, decided_at=now(), encounter_id=home)
    verdict(con, op, t["id"], buck_id, 1)


def verdict(con, op, track_id, buck_id, same):
    """Remember a yes or no about one deer. These are what later suggestions learn from."""
    old = one(con, "SELECT * FROM verdicts WHERE track_id=? AND buck_id=?", track_id, buck_id)
    if old:
        if old["same"] != same:  # saying the same thing again is not a change
            op.update("verdicts", old["id"], same=same, at=now())
    else:
        op.insert("verdicts", track_id=track_id, buck_id=buck_id, same=same, at=now())


def close_proposals(con, op, enc_id, buck_id, state):
    for p in rows(con, "SELECT * FROM match_proposals WHERE encounter_id=? AND buck_id=? AND state='open' AND captures IS NULL", enc_id, buck_id):
        op.update("match_proposals", p["id"], state="rejected" if state == "rejected" else "accepted", decided_at=now())


def dismiss_encounter(con, enc_id, dismissed=True):
    e = get(con, "encounters", enc_id)
    if e["status"] == "merged":
        raise UserError("This encounter was merged into another one.")
    with Op(con, "dismiss", f"{'Dismissed' if dismissed else 'Reopened'} {e['code']}", encounter_id=enc_id) as op:
        op.update("encounters", enc_id, status="dismissed" if dismissed else "active")


def edit_encounter(con, enc_id, data):
    e = get(con, "encounters", enc_id)
    with Op(con, "edit", f"Edited {e['code']}", encounter_id=enc_id) as op:
        if "notes" in data:
            op.update("encounters", enc_id, notes=data["notes"])
        if "start_ts" in data or "end_ts" in data:
            a, b = clean_ts(data.get("start_ts", e["start_ts"])), clean_ts(data.get("end_ts", e["end_ts"]))
            if a > b:
                raise UserError("The start must be before the end.")
            op.update("encounters", enc_id, start_ts=a, end_ts=b)
            have = {r["capture_id"]: r["id"] for r in rows(con, "SELECT * FROM encounter_captures WHERE encounter_id=?", enc_id)}
            want = {r["id"] for r in rows(con, "SELECT id FROM captures WHERE camera_id=? AND version_of IS NULL AND ts BETWEEN ? AND ?", e["camera_id"], a, b)}
            tagged = {r["capture_id"] for r in rows(con, "SELECT capture_id FROM detections WHERE encounter_id=?", enc_id)}
            if tagged - want:
                raise UserError("Photos tagged with a buck fall outside that range. Split the encounter or move those tags first.")
            if not want:
                raise UserError("There are no photos in that range.")
            for c in want - have.keys():
                op.insert("encounter_captures", encounter_id=enc_id, capture_id=c, is_reference=0)
            for c in have.keys() - want:
                op.delete("encounter_captures", have[c])


def split_encounter(con, enc_id, capture_id):
    """Everything from the chosen photo onward becomes a new encounter."""
    e = get(con, "encounters", enc_id)
    members = rows(con, """SELECT ec.*, c.ts FROM encounter_captures ec JOIN captures c ON c.id=ec.capture_id WHERE encounter_id=? ORDER BY c.ts, c.id""", enc_id)
    cut = next((i for i, m in enumerate(members) if m["capture_id"] == capture_id), None)
    if not cut:
        raise UserError("Choose a photo after the first one to split at.")
    before, after = members[:cut], members[cut:]
    with Op(con, "split", f"Split {e['code']}", encounter_id=enc_id) as op:
        new = op.insert("encounters", code=new_encounter_code(con), camera_id=e["camera_id"], start_ts=after[0]["ts"], end_ts=after[-1]["ts"],
                        origin="human", prior_confidence=e["prior_confidence"], notes=f"Split from {e['code']}.", created_at=now())
        moved = {m["capture_id"] for m in after}
        for m in after:
            op.update("encounter_captures", m["id"], encounter_id=new)
        op.update("encounters", enc_id, end_ts=before[-1]["ts"])
        for d in rows(con, "SELECT * FROM detections WHERE encounter_id=?", enc_id):
            if d["capture_id"] in moved:
                op.update("detections", d["id"], encounter_id=new)
        for t in rows(con, "SELECT id, start_ts FROM tracks WHERE encounter_id=?", enc_id):
            if t["start_ts"] >= after[0]["ts"]:
                op.update("tracks", t["id"], encounter_id=new)
        for link in rows(con, "SELECT * FROM encounter_bucks WHERE encounter_id=?", enc_id):
            has = {r["encounter_id"] for r in rows(con, "SELECT DISTINCT encounter_id FROM detections WHERE buck_id=? AND encounter_id IN (?,?)", link["buck_id"], enc_id, new)}
            if new in has and enc_id not in has:
                op.update("encounter_bucks", link["id"], encounter_id=new)
            elif new in has:
                op.insert("encounter_bucks", encounter_id=new, **{k: link[k] for k in ("buck_id", "state", "confidence", "rationale", "source", "updated_at")})
    return new


def fold_encounter(con, op, source, target):
    """Move contents of one encounter into another and retain the old record as merged."""
    have = {r["capture_id"] for r in rows(con, "SELECT capture_id FROM encounter_captures WHERE encounter_id=?", target["id"])}
    for m in rows(con, "SELECT * FROM encounter_captures WHERE encounter_id=?", source["id"]):
        if m["capture_id"] in have:
            op.delete("encounter_captures", m["id"])
        else:
            op.update("encounter_captures", m["id"], encounter_id=target["id"])
    for link in rows(con, "SELECT * FROM encounter_bucks WHERE encounter_id=?", source["id"]):
        other = one(con, "SELECT * FROM encounter_bucks WHERE encounter_id=? AND buck_id=?", target["id"], link["buck_id"])
        if not other:
            op.update("encounter_bucks", link["id"], encounter_id=target["id"])
        else:
            if STRENGTH[link["state"]] > STRENGTH[other["state"]]:
                op.update("encounter_bucks", other["id"], state=link["state"], confidence=link["confidence"], rationale=link["rationale"], source=link["source"])
            op.delete("encounter_bucks", link["id"])
    for d in rows(con, "SELECT * FROM detections WHERE encounter_id=?", source["id"]):
        op.update("detections", d["id"], encounter_id=target["id"])
    for t in rows(con, "SELECT id FROM tracks WHERE encounter_id=?", source["id"]):
        op.update("tracks", t["id"], encounter_id=target["id"])
    for p in rows(con, "SELECT * FROM match_proposals WHERE encounter_id=? AND state='open'", source["id"]):
        op.update("match_proposals", p["id"], encounter_id=target["id"])
        if p["buck_id"] and one(con, "SELECT id FROM encounter_bucks WHERE encounter_id=? AND buck_id=? AND state<>'rejected'", target["id"], p["buck_id"]):
            op.update("match_proposals", p["id"], state="accepted", decided_at=now())  # already answered there
    op.update("encounters", target["id"], start_ts=min(target["start_ts"], source["start_ts"]), end_ts=max(target["end_ts"], source["end_ts"]))
    op.update("encounters", source["id"], status="merged", merged_into=target["id"])


def merge_encounters(con, source_id, target_id):
    a, b = get(con, "encounters", source_id), get(con, "encounters", target_id)
    if source_id == target_id or "merged" in (a["status"], b["status"]):
        raise UserError("Choose two different active encounters.")
    if a["camera_id"] != b["camera_id"]:
        raise UserError("Encounters from different cameras can't be merged.")
    with Op(con, "merge", f"Merged {a['code']} into {b['code']}", encounter_id=target_id) as op:
        fold_encounter(con, op, a, b)


def encounters(con, where="1", args=(), limit=None, offset=0):
    """Encounter summaries, newest first."""
    sql = f"""SELECT e.*, cam.name camera, (SELECT COUNT(*) FROM encounter_captures ec WHERE ec.encounter_id=e.id) frames,
              (SELECT COUNT(DISTINCT capture_id) FROM detections d WHERE d.encounter_id=e.id) evidence,
              COALESCE((SELECT d.capture_id FROM detections d JOIN assets a ON a.capture_id=d.capture_id WHERE d.encounter_id=e.id ORDER BY
                        d.capture_id IN (SELECT hero_capture_id FROM bucks) DESC, a.width DESC, d.id LIMIT 1),
                       (SELECT an.capture_id FROM tracks t JOIN animals an ON an.id=t.best_id WHERE t.encounter_id=e.id AND t.status<>'not_buck' ORDER BY t.tier, an.quality DESC LIMIT 1),
                       (SELECT ec.capture_id FROM encounter_captures ec WHERE ec.encounter_id=e.id ORDER BY is_reference DESC, id LIMIT 1)) cover_id
              FROM encounters e JOIN cameras cam ON cam.id=e.camera_id WHERE {where} ORDER BY e.start_ts DESC, e.id DESC"""
    if limit:
        sql += f" LIMIT {int(limit)} OFFSET {int(offset)}"
    out = rows(con, sql, *args)
    links = {}
    m = month(con)
    for r in rows(con, """SELECT eb.*, b.code, b.nickname, b.color FROM encounter_bucks eb JOIN bucks b ON b.id=eb.buck_id ORDER BY eb.state='rejected', eb.id"""):
        links.setdefault(r["encounter_id"], []).append(r)
    covers = {p["id"]: p for p in photos(con, [e["cover_id"] for e in out if e["cover_id"]])}
    unknown = {r["encounter_id"]: r["n"] for r in rows(con, "SELECT encounter_id, COUNT(*) n FROM detections WHERE buck_id IS NULL GROUP BY 1")}
    for e in out:
        e["bucks"] = links.get(e["id"], [])
        e["season"] = season_of(e["start_ts"], m)
        e["cover"] = covers.get(e["cover_id"])
        states = {b["state"] for b in e["bucks"]} - {"rejected"}
        e["state"] = e["status"] if e["status"] != "active" else "confirmed" if "confirmed" in states else "probable" if states else "unassigned"
        e["unidentified_tags"] = unknown.get(e["id"], 0)
    return out


def encounter_detail(con, enc_id):
    get(con, "encounters", enc_id)
    e = encounters(con, "e.id=?", (enc_id,))[0]
    members = rows(con, """SELECT ec.capture_id, ec.is_reference FROM encounter_captures ec JOIN captures c ON c.id=ec.capture_id
                           WHERE ec.encounter_id=? AND (c.version_of IS NULL OR c.version_of NOT IN (SELECT capture_id FROM encounter_captures WHERE encounter_id=?))
                           ORDER BY c.ts, c.id""", enc_id, enc_id)
    ref = {m["capture_id"]: m["is_reference"] for m in members}
    e["photos"] = photos(con, [m["capture_id"] for m in members])
    for p in e["photos"]:
        p["is_reference"] = ref[p["id"]]
    e["neighbours"] = [{k: n[k] for k in ("id", "code", "start_ts", "end_ts", "state")} for n in encounters(
        con, "e.camera_id=? AND e.id<>? AND e.status='active' AND e.end_ts>=datetime(?, '-3 hours') AND e.start_ts<=strftime('%Y-%m-%dT%H:%M:%S', ?, '+3 hours')",
        (e["camera_id"], enc_id, e["start_ts"], e["end_ts"]))]
    e["candidates"] = candidates(con, e)
    deer = rows(con, """SELECT t.id, t.status, t.tier, t.buck_id, a.capture_id, a.x, a.y, a.w, a.h, a.hx, a.hy, a.hw, a.hh, b.code, b.nickname, b.color,
                               (SELECT COUNT(*) FROM animals n WHERE n.track_id=t.id) photos_n FROM tracks t JOIN animals a ON a.id=t.best_id LEFT JOIN bucks b ON b.id=t.buck_id
                        WHERE t.encounter_id=? AND t.status<>'not_buck' ORDER BY t.tier, photos_n DESC""", enc_id)
    covers = {p["id"]: p for p in photos(con, [d["capture_id"] for d in deer])}
    e["deer"] = [{**{k: d[k] for k in ("id", "status", "tier", "buck_id", "code", "nickname", "color", "photos_n")},
                  "best": {**covers[d["capture_id"]], "focus": {k: d[k] for k in ("x", "y", "w", "h", "hx", "hy", "hw", "hh")}}} for d in deer]
    e["history"] = history(con, encounter_id=enc_id)
    return e


def bursts(con, camera=None):
    """Suggested groups of photos not yet in any encounter. Computed on request, never stored."""
    gap = int(setting(con, "encounter_gap_minutes"))
    sql = f"""SELECT c.id, c.camera_id, c.ts, c.triage FROM captures c WHERE c.ts IS NOT NULL AND c.version_of IS NULL AND {HAS_FILE}
              AND COALESCE(c.triage,'') NOT IN ('empty','non_deer','antlerless')
              AND NOT EXISTS (SELECT 1 FROM encounter_captures ec JOIN encounters e ON e.id=ec.encounter_id WHERE ec.capture_id=c.id AND e.status='active')"""
    data = rows(con, sql + (" AND c.camera_id=?" if camera else "") + " ORDER BY c.camera_id, c.ts", *([camera] if camera else []))
    groups = []
    for r in data:
        g = groups[-1] if groups else None
        if g and g["camera_id"] == r["camera_id"] and minutes_between(g["end_ts"], r["ts"]) <= gap:
            g["ids"].append(r["id"])
            g["end_ts"] = r["ts"]
        else:
            groups.append({"camera_id": r["camera_id"], "start_ts": r["ts"], "end_ts": r["ts"], "ids": [r["id"]]})
    groups.sort(key=lambda g: g["start_ts"], reverse=True)
    covers = {p["id"]: p for p in photos(con, [g["ids"][len(g["ids"]) // 2] for g in groups])}
    for g in groups:
        g["cover"] = covers[g["ids"][len(g["ids"]) // 2]]
        g["camera"] = g["cover"]["camera"]
    return groups


# ---------- sightings, seasons, bucks ----------

def sightings(con, buck_id=None):
    """One row per buck per encounter. Dates come from tagged photos when there are any, not window edges."""
    out = rows(con, f"""SELECT eb.id, eb.encounter_id, eb.buck_id, eb.state, eb.confidence, eb.rationale, eb.source, e.code, e.camera_id, cam.name camera,
                               e.start_ts, e.end_ts, e.origin, e.prior_confidence,
                               COALESCE((SELECT MIN(c.ts) FROM detections d JOIN captures c ON c.id=d.capture_id WHERE d.encounter_id=e.id AND d.buck_id=eb.buck_id), e.start_ts) first_seen,
                               COALESCE((SELECT MAX(c.ts) FROM detections d JOIN captures c ON c.id=d.capture_id WHERE d.encounter_id=e.id AND d.buck_id=eb.buck_id), e.end_ts) last_seen
                        FROM encounter_bucks eb JOIN encounters e ON e.id=eb.encounter_id JOIN cameras cam ON cam.id=e.camera_id
                        WHERE e.status='active' AND eb.state<>'rejected' {'AND eb.buck_id=?' if buck_id else ''} ORDER BY first_seen""",
               *([buck_id] if buck_id else []))
    m = month(con)
    for s in out:
        s["season"] = season_of(s["first_seen"], m)
    return out


def visits(con, items):
    """Collapse one buck's overlapping or back-to-back encounters at a camera into single visits."""
    gap, out = int(setting(con, "encounter_gap_minutes")), []
    for s in sorted(items, key=lambda s: (s["buck_id"], s["camera_id"], s["first_seen"])):
        v = out[-1] if out else None
        if v and v["buck_id"] == s["buck_id"] and v["camera_id"] == s["camera_id"] and (
                s["first_seen"] <= v["last_seen"] or minutes_between(v["last_seen"], s["first_seen"]) <= gap):
            v["last_seen"] = max(v["last_seen"], s["last_seen"])
            if s["state"] == "confirmed":
                v["state"] = "confirmed"
        else:
            out.append(dict(s))
    return out


def summarise(b, items):
    for state in ACTIVE:
        own = [s for s in items if s["state"] == state]
        b[state] = len(own)
        b[f"{state}_first"] = min((s["first_seen"] for s in own), default=None)
        b[f"{state}_last"] = max((s["last_seen"] for s in own), default=None)
    b["seasons"] = sorted({s["season"] for s in items}, reverse=True)
    b["confirmed_seasons"] = sorted({s["season"] for s in items if s["state"] == "confirmed"})
    b["cameras"] = sorted({s["camera"] for s in items})
    return b


def hero(con, b):
    """His cover photo, with a box around him when the app knows where he is."""
    p = cover_photo(con, b)
    if p:
        mine = [a for a, d in deer_tags(con, [p["id"]]).items() if d["buck_id"] == b["id"]]
        p["focus"] = one(con, "SELECT x, y, w, h, hx, hy, hw, hh FROM animals WHERE id=?", mine[0]) if mine else None
    return p


def cover_photo(con, b):
    """The chosen cover, or his clearest tagged photo if none is chosen or that file is not on this computer yet."""
    p = photos(con, [b["hero_capture_id"]])[0] if b["hero_capture_id"] else None
    if p and p["asset"]:
        return p
    r = one(con, """SELECT d.capture_id FROM detections d JOIN assets a ON a.capture_id=d.capture_id WHERE d.buck_id=? AND a.decode_status='ok'
                    ORDER BY (SELECT MAX(n.quality) FROM animals n WHERE n.capture_id=d.capture_id AND (d.x IS NULL OR ABS(n.x-d.x)+ABS(n.y-d.y)<0.05)) DESC NULLS LAST,
                    a.width DESC, d.id LIMIT 1""", b["id"])
    return photos(con, [r["capture_id"]])[0] if r else p


def list_bucks(con, gallery=False):
    by = {}
    for s in sightings(con):
        by.setdefault(s["buck_id"], []).append(s)
    out = [summarise(b, by.get(b["id"], [])) for b in rows(con, "SELECT * FROM bucks ORDER BY code")]
    for b in out:
        b["hero"] = hero(con, b)
    if gallery:
        add_gallery(con, out)
    return out


def add_gallery(con, bucks):
    """For the catalogue: each buck's best photo from every season he is in, oldest first, with what is recorded for it."""
    his, records = tagged(con), {}
    for r in rows(con, "SELECT * FROM buck_seasons"):
        records.setdefault(r["buck_id"], {})[r["season"]] = r
    picks = {}
    for b in bucks:
        mine, recorded = his.get(b["id"], []), records.get(b["id"], {})
        for s in {t["season"] for t in mine if t["season"] is not None} | recorded.keys():
            picks[b["id"], s] = best_photos([t for t in mine if t["season"] == s], recorded.get(s), b["hero_capture_id"], 1)
    found = {p["id"]: p for p in photos(con, [t["id"] for best in picks.values() for t in best])}
    for b in bucks:
        ages = carried_ages(records.get(b["id"], {}), b["confirmed_seasons"])
        b["gallery"] = [{"season": s, "label": season_label(s), "record": records.get(b["id"], {}).get(s), "derived_age": ages.get(s),
                         "photo": next(({**found[t["id"]], **t} for t in best), None)} for (who, s), best in sorted(picks.items()) if who == b["id"]]


def tagged(con, buck_id=None):
    """{buck: his tagged photos, oldest first}: season, whether his identity there is confirmed, where he stands, and any open question."""
    m, out, doubts = month(con), {}, {}
    for q in rows(con, """SELECT q.id, q.from_buck_id, q.captures, b.id buck_id, b.code, b.nickname FROM match_proposals q JOIN bucks b ON b.id=q.buck_id
                          JOIN encounters e ON e.id=q.encounter_id WHERE q.state='open' AND e.status='active' AND q.from_buck_id IS NOT NULL"""):
        for c in (q["captures"] or "").split(","):
            if c:
                doubts[q["from_buck_id"], int(c)] = {k: q[k] for k in ("buck_id", "code", "nickname")}
    found = rows(con, f"""SELECT d.buck_id, d.capture_id id, c.ts, d.state, d.encounter_id, EXISTS (SELECT 1 FROM assets a WHERE a.decode_status='ok' AND
                                 (a.capture_id=c.id OR a.capture_id IN (SELECT v.id FROM captures v WHERE v.version_of=c.id))) readable FROM detections d JOIN captures c ON c.id=d.capture_id
                          WHERE d.buck_id {'=?' if buck_id else 'IS NOT NULL'} ORDER BY c.ts, c.id""", *([buck_id] if buck_id else []))
    tags = {(d["buck_id"], d["capture_id"]): a for a, d in deer_tags(con, list(dict.fromkeys(r["id"] for r in found))).items()}
    ids, seen = list(tags.values()), {}
    for i in range(0, len(ids), 500):
        for a in rows(con, f"SELECT id, x, y, w, h, hx, hy, hw, hh, quality FROM animals WHERE id IN ({marks(ids[i:i + 500])})", *ids[i:i + 500]):
            seen[a.pop("id")] = a
    done = set()
    for r in found:
        who = r.pop("buck_id")
        if (who, r["id"]) in done:
            continue
        done.add((who, r["id"]))
        r.update(season=season_of(r["ts"], m) if r["ts"] else None, focus=seen.get(tags.get((who, r["id"]))), doubt=doubts.get((who, r["id"])), identity=r.pop("state"))
        out.setdefault(who, []).append(r)
    return out


def best_photos(items, record, cover, limit=3):
    """The photos that stand for a season: the views a person chose, then the cover, then the clearest.
    Photos under question come last and confirmed ones first, and different visits are preferred to near-identical frames."""
    by = {t["id"]: t for t in items}
    out = [by.get(record[k]) or {"id": record[k], "identity": None, "doubt": None} for k in ("front_capture_id", "side_capture_id") if record and record[k]]
    rest = sorted((t for t in items if t["id"] not in {o["id"] for o in out}),
                  key=lambda t: (not t["readable"], t["doubt"] is not None, t["identity"] != "confirmed", t["id"] != cover, -(t["focus"]["quality"] if t["focus"] else -50)))
    fresh = []
    for t in rest:
        if t["encounter_id"] not in {o.get("encounter_id") for o in out + fresh}:
            fresh.append(t)
    return (out + fresh + [t for t in rest if t not in fresh])[:limit]


def carried_ages(records, confirmed):
    """Ages counted from the baseline season. Only between seasons in which a person confirmed this same animal."""
    base = next((r for r in records.values() if r["age_baseline"] and r["age_low"] is not None), None)
    out = {}
    for s in confirmed if base and base["season"] in confirmed else ():
        low, high = (base[k] + s - base["season"] for k in ("age_low", "age_high"))
        if s != base["season"] and low >= 0 and not (s in records and records[s]["age_low"] is not None):
            out[s] = {"low": low, "high": high, "from": season_label(base["season"])}
    return out


def all_seasons(con):
    m = month(con)
    return {season_of(r["ts"], m) for r in rows(con, f"SELECT DISTINCT substr(ts,1,10) ts FROM captures c WHERE ts IS NOT NULL AND {HAS_FILE}")}


def buck_detail(con, buck_id):
    b = get(con, "bucks", buck_id)
    seen = sightings(con, buck_id)
    summarise(b, seen)
    b["hero"] = hero(con, b)
    b["sightings"] = seen
    b["visits"] = {s: len([v for v in visits(con, seen) if v["state"] == s]) for s in ACTIVE}
    m = month(con)
    mine_all = tagged(con, buck_id).get(buck_id, [])
    full = {p["id"]: p for p in photos(con, [t["id"] for t in mine_all])}
    records = {r["season"]: r for r in rows(con, "SELECT * FROM buck_seasons WHERE buck_id=?", buck_id)}
    imported = {}
    for r in rows(con, f"SELECT substr(ts,1,10) ts, COUNT(*) n FROM captures c WHERE ts IS NOT NULL AND version_of IS NULL AND {HAS_FILE} GROUP BY 1"):
        k = season_of(r["ts"], m)
        imported[k] = imported.get(k, 0) + r["n"]
    mine = set(b["seasons"]) | records.keys()
    span = mine | imported.keys()
    chosen = {p["id"]: p for p in photos(con, [r[k] for r in records.values() for k in ("front_capture_id", "side_capture_id") if r[k]])}
    ages = carried_ages(records, b["confirmed_seasons"])
    b["season_cards"] = []
    for s in range(min(span), max(span) + 1) if span else []:
        own = [x for x in seen if x["season"] == s]
        r, his = records.get(s), [t for t in mine_all if t["season"] == s]
        card = {"season": s, "label": season_label(s), "record": r, "confirmed": len([x for x in own if x["state"] == "confirmed"]),
                "probable": len([x for x in own if x["state"] == "probable"]), "imported_photos": imported.get(s, 0),
                "photos": [{**full[t["id"]], **t} for t in his], "derived_age": ages.get(s),
                "best": [t["id"] for t in best_photos(his, r, b["hero_capture_id"])],
                "front": chosen.get(r["front_capture_id"]) if r else None, "side": chosen.get(r["side_capture_id"]) if r else None}
        b["season_cards"].append(card)
    b["candidates"] = [dict(p, encounter=encounters(con, "e.id=?", (p["encounter_id"],))[0]) for p in rows(
        con, """SELECT p.* FROM match_proposals p JOIN encounters e ON e.id=p.encounter_id WHERE p.buck_id=? AND p.state='open' AND e.status='active'""", buck_id)]
    b["leaving"] = rows(con, """SELECT p.id, p.encounter_id, p.captures, p.rationale, e.code encounter, e.start_ts, o.id to_id, o.code, o.nickname FROM match_proposals p
                                JOIN encounters e ON e.id=p.encounter_id JOIN bucks o ON o.id=p.buck_id
                                WHERE p.from_buck_id=? AND p.state='open' AND e.status='active'""", buck_id)
    b["merged_from"] = rows(con, "SELECT id, code, nickname FROM bucks WHERE merged_into=?", buck_id)
    b["merged_target"] = one(con, "SELECT id, code, nickname FROM bucks WHERE id=?", b["merged_into"]) if b["merged_into"] else None
    b["history"] = history(con, buck_id=buck_id)
    return b


BUCK_FIELDS = ("nickname", "color", "status", "identity", "confidence", "traits", "body_traits", "notes", "hero_capture_id")


def create_buck(con, data):
    code = f"B-{next_number(con, 'next_buck_number'):03d}"
    with Op(con, "create", f"Created profile {code}") as op:
        op.buck_id = op.insert("bucks", code=code, created_at=now(), **{k: data[k] for k in BUCK_FIELDS if k in data and k != "status"})
    return op.buck_id


def edit_buck(con, buck_id, data):
    b = active_buck(con, buck_id)
    values = {k: data[k] for k in BUCK_FIELDS if k in data}
    if values.get("status") == "merged":
        raise UserError("Use Merge to combine profiles.")
    with Op(con, "edit", f"Updated {buck_label(b)}", buck_id) as op:
        op.update("bucks", buck_id, **values)


NUMERIC = {"age_low": 25, "age_high": 25, "points_left": 40, "points_right": 40, "points_total": 80, "score_low": 400, "score_high": 400}
SEASON_TEXT = ("age_basis", "age_confidence", "points_certainty", "uncertain_side", "score_type", "score_reason", "antler_notes", "body_notes", "notes", "confidence")


def edit_season(con, buck_id, season, data):
    b = active_buck(con, buck_id)
    old = one(con, "SELECT * FROM buck_seasons WHERE buck_id=? AND season=?", buck_id, season)
    values = {k: data[k] for k in SEASON_TEXT if k in data}
    for k, top in NUMERIC.items():
        if k in data:
            v = data[k]
            if v in ("", None):
                values[k] = None
                continue
            try:
                v = float(v)
            except (TypeError, ValueError):
                raise UserError("Please enter numbers only.") from None
            if not 0 <= v <= top:
                raise UserError(f"{k.replace('_', ' ').capitalize()} should be between 0 and {top}.")
            if k.startswith("points"):
                if v != int(v):
                    raise UserError("Points should be whole numbers.")
                v = int(v)
            values[k] = v
    merged = {**(old or {}), **values}
    for what in ("age", "score"):
        lo, hi = merged.get(f"{what}_low"), merged.get(f"{what}_high")
        if (lo is None) != (hi is None):
            values[f"{what}_low"] = values[f"{what}_high"] = lo if lo is not None else hi
        elif lo is not None and lo > hi:
            raise UserError(f"The low {what} is higher than the high {what}.")
    if merged.get("score_low") is not None and not (merged.get("score_reason") or "").strip():
        raise UserError("Add a short reason for the score so you know later how it was judged.")
    for k in ("front_capture_id", "side_capture_id"):
        if k in data:
            if data[k]:
                cap = get(con, "captures", data[k], "photo")
                if not cap["ts"] or season_of(cap["ts"], month(con)) != season:
                    raise UserError("That photo is from a different season.")
                if not one(con, "SELECT id FROM detections WHERE capture_id=? AND buck_id=?", data[k], buck_id):
                    raise UserError("Tag this buck in the photo before using it to represent him.")
            values[k] = data[k]
    with Op(con, "season", f"Updated {buck_label(b)} for {season_label(season)}", buck_id) as op:
        if data.get("age_baseline"):
            for r in rows(con, "SELECT id FROM buck_seasons WHERE buck_id=? AND age_baseline=1 AND season<>?", buck_id, season):
                op.update("buck_seasons", r["id"], age_baseline=0)
        if "age_baseline" in data:
            values["age_baseline"] = int(bool(data["age_baseline"]))
        if old:
            op.update("buck_seasons", old["id"], **values, updated_at=now())
        else:
            op.insert("buck_seasons", buck_id=buck_id, season=season, updated_at=now(), **values)


def merge_bucks(con, source_id, target_id):
    """Fold one profile into another. The old profile is kept, marked merged, and the action can be undone."""
    if source_id == target_id:
        raise UserError("Choose a different profile to merge into.")
    a, b = active_buck(con, source_id), active_buck(con, target_id)
    both = one(con, "SELECT x.capture_id FROM detections x JOIN detections y ON y.capture_id=x.capture_id WHERE x.buck_id=? AND y.buck_id=?", source_id, target_id)
    if both:
        raise UserError(f"{a['code']} and {b['code']} are tagged as separate deer in the same photo, so they can't be one animal. Correct that photo first if it is wrong.")
    from .organise import adopt
    with Op(con, "merge", f"Merged {buck_label(a)} into {buck_label(b)}", target_id) as op:
        adopt(con, op, source_id)
        if not one(con, "SELECT id FROM detections WHERE buck_id=? AND source NOT LIKE 'ai%'", target_id):
            adopt(con, op, target_id)
        for link in rows(con, "SELECT * FROM encounter_bucks WHERE buck_id=?", source_id):
            other = one(con, "SELECT * FROM encounter_bucks WHERE encounter_id=? AND buck_id=?", link["encounter_id"], target_id)
            if not other:
                op.update("encounter_bucks", link["id"], buck_id=target_id)
            else:
                if STRENGTH[link["state"]] > STRENGTH[other["state"]]:
                    op.update("encounter_bucks", other["id"], state=link["state"], confidence=link["confidence"], rationale=link["rationale"], source=link["source"])
                op.delete("encounter_bucks", link["id"])
        for d in rows(con, "SELECT * FROM detections WHERE buck_id=?", source_id):
            op.update("detections", d["id"], buck_id=target_id)
        have = {r["season"] for r in rows(con, "SELECT season FROM buck_seasons WHERE buck_id=?", target_id)}
        base = one(con, "SELECT id FROM buck_seasons WHERE buck_id=? AND age_baseline=1", target_id)
        for r in rows(con, "SELECT * FROM buck_seasons WHERE buck_id=?", source_id):
            if r["season"] not in have:  # conflicting season notes stay on the retained old record
                copy = {k: v for k, v in r.items() if k not in ("id", "buck_id")}
                if base:
                    copy["age_baseline"] = 0
                op.insert("buck_seasons", buck_id=target_id, **copy)
        for p in rows(con, "SELECT * FROM match_proposals WHERE buck_id=?", source_id):
            op.update("match_proposals", p["id"], buck_id=target_id)
        for t in rows(con, "SELECT id FROM tracks WHERE buck_id=?", source_id):
            op.update("tracks", t["id"], buck_id=target_id)
        for v in rows(con, "SELECT * FROM verdicts WHERE buck_id=?", source_id):
            if one(con, "SELECT id FROM verdicts WHERE track_id=? AND buck_id=?", v["track_id"], target_id):
                op.delete("verdicts", v["id"])
            else:
                op.update("verdicts", v["id"], buck_id=target_id)
        op.update("bucks", source_id, status="merged", merged_into=target_id)


def split_buck(con, buck_id, encounter_ids, nickname=""):
    """Move chosen encounters out of a profile into a new one."""
    b = active_buck(con, buck_id)
    links = [r for r in rows(con, "SELECT * FROM encounter_bucks WHERE buck_id=? AND state<>'rejected'", buck_id) if r["encounter_id"] in set(encounter_ids)]
    if not links:
        raise UserError("Choose at least one sighting to move.")
    code = f"B-{next_number(con, 'next_buck_number'):03d}"
    from .organise import adopt
    with Op(con, "split", f"Split {len(links)} sighting{'s' * (len(links) != 1)} from {buck_label(b)} into {code}", buck_id) as op:
        new = op.insert("bucks", code=code, nickname=nickname, color="#c98f6b", notes=f"Split from {buck_label(b)}.", created_at=now())
        adopt(con, op, buck_id)
        moved = set()
        for link in links:
            op.update("encounter_bucks", link["id"], buck_id=new)
            for d in rows(con, "SELECT * FROM detections WHERE encounter_id=? AND buck_id=?", link["encounter_id"], buck_id):
                op.update("detections", d["id"], buck_id=new)
                moved.add(d["capture_id"])
            for t in rows(con, "SELECT id FROM tracks WHERE encounter_id=? AND buck_id=?", link["encounter_id"], buck_id):
                op.update("tracks", t["id"], buck_id=new)
                for v in rows(con, "SELECT id FROM verdicts WHERE track_id=? AND buck_id=? AND same=1", t["id"], buck_id):
                    op.update("verdicts", v["id"], buck_id=new)
        if b["hero_capture_id"] in moved:
            op.update("bucks", buck_id, hero_capture_id=None)
            op.update("bucks", new, hero_capture_id=b["hero_capture_id"])
        for r in rows(con, "SELECT * FROM buck_seasons WHERE buck_id=?", buck_id):
            gone = {k: None for k in ("front_capture_id", "side_capture_id") if r[k] in moved}
            if gone:
                op.update("buck_seasons", r["id"], **gone)
    return new


# ---------- matching ----------

def candidates(con, enc):
    """Rank profiles worth comparing, with plain-language evidence. No scores and no automatic decisions."""
    out = []
    linked = {b["buck_id"]: b["state"] for b in enc["bucks"]}
    open_p = {p["buck_id"]: p for p in rows(con, "SELECT * FROM match_proposals WHERE encounter_id=? AND buck_id IS NOT NULL AND state='open'", enc["id"])}
    together = {r["buck_id"]: r["ts"] for r in rows(con, """SELECT k.buck_id, MIN(c.ts) ts FROM detections u JOIN detections k ON k.capture_id=u.capture_id AND k.buck_id IS NOT NULL
        JOIN captures c ON c.id=u.capture_id WHERE u.encounter_id=? AND u.buck_id IS NULL GROUP BY k.buck_id""", enc["id"])}
    points = [r["points_visible"] for r in rows(con, "SELECT points_visible FROM detections WHERE encounter_id=? AND buck_id IS NULL AND points_visible IS NOT NULL", enc["id"])]
    seen = {}
    for s in sightings(con):
        if s["encounter_id"] != enc["id"]:
            seen.setdefault(s["buck_id"], []).append(s)
    for b in rows(con, "SELECT * FROM bucks WHERE status='active'"):
        if linked.get(b["id"]) in ACTIVE:
            continue
        own, reasons, against, rank = seen.get(b["id"], []), [], [], [3, 0]
        p = open_p.get(b["id"])
        if p:
            reasons.append(f"Earlier screening: {p['prior_state'] or 'possible match'}. {p['rationale']}")
            rank[0] = 0
        same = [s for s in own if s["season"] == enc["season"]]
        def gap(s):
            if s["first_seen"] <= enc["end_ts"] and s["last_seen"] >= enc["start_ts"]:
                return 0
            return min(minutes_between(s["last_seen"], enc["start_ts"]), minutes_between(s["first_seen"], enc["end_ts"]))
        if same:
            near = min(same, key=gap)
            g = gap(near)
            rank = [min(rank[0], 1), g]
            where = "the same camera" if near["camera_id"] == enc["camera_id"] else near["camera"]
            when = "during the same window" if g == 0 else f"{human_gap(g)} {'earlier' if near['first_seen'] < enc['start_ts'] else 'later'}"
            reasons.append(f"Same season. {near['state'].capitalize()} sighting at {where} {when}.")
        elif own:
            near = min(own, key=lambda s: abs(s["season"] - enc["season"]))
            years = abs(near["season"] - enc["season"])
            rank = [min(rank[0], 2), years]
            reasons.append(f"Different season ({season_label(near['season'])}). Antlers regrow each year, so compare face, body and frame style, not just rack shape.")
        rec = one(con, "SELECT * FROM buck_seasons WHERE buck_id=? AND season=?", b["id"], enc["season"])
        if points and rec and rec["points_total"]:
            text = f"{max(points)} points visible here; {rec['points_total']} recorded for him this season."
            (against if max(points) > rec["points_total"] and rec["points_certainty"] == "counted" else reasons).append(text)
        if b["id"] in together:
            against.append(f"Appears beside the unidentified deer in the same photo ({together[b['id']][11:19]}), so he is a different animal there.")
            rank[0] = 8
        if linked.get(b["id"]) == "rejected":
            against.append("You already ruled him out for this encounter.")
            rank[0] = 9
        ref = same or own
        ids = [r["capture_id"] for r in rows(con, f"""SELECT d.capture_id FROM detections d JOIN assets a ON a.capture_id=d.capture_id WHERE d.buck_id=? AND d.encounter_id IN ({marks(ref)})
                                                     ORDER BY d.capture_id=? DESC, a.width DESC LIMIT 6""", b["id"], *[s["encounter_id"] for s in ref], b["hero_capture_id"] or 0)] if ref else []
        out.append({"buck_id": b["id"], "code": b["code"], "nickname": b["nickname"], "color": b["color"], "traits": b["traits"], "reasons": reasons, "against": against,
                    "proposal_id": p["id"] if p else None, "rank": rank, "photos": photos(con, ids) or [x for x in [hero(con, b)] if x]})
    out.sort(key=lambda c: c["rank"])
    others = rows(con, """SELECT p.* FROM match_proposals p WHERE (p.encounter_id=? OR p.other_encounter_id=?) AND p.other_encounter_id IS NOT NULL AND p.state='open'""", enc["id"], enc["id"])
    for p in others:
        p["encounter"] = encounters(con, "e.id=?", (p["other_encounter_id"] if p["encounter_id"] == enc["id"] else p["encounter_id"],))[0]
    return {"bucks": out, "encounters": others}


def human_gap(minutes):
    if minutes < 90:
        return f"{round(minutes)} minutes"
    if minutes < 48 * 60:
        return f"{round(minutes / 60)} hours"
    return f"{round(minutes / 1440)} days"


def open_proposals(con):
    out = rows(con, """SELECT p.* FROM match_proposals p JOIN encounters e ON e.id=p.encounter_id LEFT JOIN encounters o ON o.id=p.other_encounter_id
                       WHERE p.state='open' AND e.status='active' AND COALESCE(o.status,'active')='active' ORDER BY p.pairs IS NULL, p.id""")
    for p in out:
        p["encounter"] = encounters(con, "e.id=?", (p["encounter_id"],))[0]
        p["other"] = encounters(con, "e.id=?", (p["other_encounter_id"],))[0] if p["other_encounter_id"] else None
        for key, pk in (("buck", p["buck_id"]), ("from_buck", p["from_buck_id"])):
            if pk:
                b = get(con, "bucks", pk)
                p[key] = {**{k: b[k] for k in ("id", "code", "nickname", "color")}, "hero": hero(con, b)}
    return out


def decide_proposal(con, pk, accept):
    """Accept records a probable match, never a confirmed one. Two unassigned encounters get one new shared profile."""
    p = get(con, "match_proposals", pk, "suggestion")
    if p["state"] != "open":
        raise UserError("That suggestion has already been reviewed.")
    if p["buck_id"]:
        set_encounter_buck(con, p["encounter_id"], p["buck_id"], "probable" if accept else "rejected", rationale=p["rationale"])
        return p["buck_id"]
    if not accept:
        with Op(con, "rejected", "Kept two encounters as separate deer", encounter_id=p["encounter_id"]) as op:
            op.update("match_proposals", pk, state="rejected", decided_at=now())
        return None
    pair = (p["encounter_id"], p["other_encounter_id"])
    known = {r["buck_id"] for r in rows(con, "SELECT DISTINCT eb.buck_id FROM encounter_bucks eb WHERE eb.encounter_id IN (?,?) AND eb.state<>'rejected'", *pair)}
    if len(known) > 1:
        raise UserError("These encounters already belong to different profiles. Merge those profiles instead if they are the same buck.")
    buck = known.pop() if known else create_buck(con, {"notes": f"Created from a possible match: {p['rationale']}"})
    for e in pair:
        if not one(con, "SELECT id FROM encounter_bucks WHERE encounter_id=? AND buck_id=? AND state<>'rejected'", e, buck):
            set_encounter_buck(con, e, buck, "probable", rationale=p["rationale"])
    with Op(con, "accept", "Accepted a possible match between two encounters", buck, p["encounter_id"]) as op:
        op.update("match_proposals", pk, state="accepted", decided_at=now())
    return buck


def version_links(con):
    from .imaging import similarity
    out = []
    for v in rows(con, f"""SELECT v.* FROM version_links v WHERE v.state='open' AND EXISTS (SELECT 1 FROM assets a WHERE a.capture_id=v.capture_a)
                           AND EXISTS (SELECT 1 FROM assets a WHERE a.capture_id=v.capture_b) ORDER BY v.id"""):
        sig = {r["capture_id"]: r["signature"] for r in rows(con, "SELECT capture_id, signature FROM assets WHERE capture_id IN (?,?)", v["capture_a"], v["capture_b"])}
        s = similarity(sig.get(v["capture_a"]), sig.get(v["capture_b"]))
        v["scene"] = None if s is None else "The two scenes look nearly identical." if s > 0.97 else "The scenes look similar." if s > 0.85 else "The scenes look different. These may be separate photos."
        v["a"], v["b"] = photos(con, [v["capture_a"], v["capture_b"]])
        out.append(v)
    return out


def decide_version(con, pk, accept):
    """Link two files as versions of one capture. Both files are kept; the capture is then counted once."""
    v = get(con, "version_links", pk, "suggestion")
    if v["state"] != "open":
        raise UserError("That pair has already been reviewed.")
    keep, alt = get(con, "captures", v["capture_a"]), get(con, "captures", v["capture_b"])
    if accept and (keep["version_of"] or alt["version_of"]):
        raise UserError("One of these photos is already linked to another version.")
    with Op(con, "version", "Linked two files as the same photo" if accept else "Kept two files as separate photos") as op:
        op.update("version_links", pk, state="accepted" if accept else "rejected", decided_at=now())
        if not accept:
            return
        op.update("captures", alt["id"], version_of=keep["id"])
        for a in rows(con, "SELECT id, track_id FROM animals WHERE capture_id=? AND track_id IS NOT NULL", alt["id"]):
            op.update("animals", a["id"], track_id=None)  # the same deer must not count twice
            left = one(con, "SELECT id FROM animals WHERE track_id=? ORDER BY quality DESC LIMIT 1", a["track_id"])
            op.update("tracks", a["track_id"], best_id=left["id"] if left else None)
        for d in rows(con, "SELECT * FROM detections WHERE capture_id=?", alt["id"]):
            twin = one(con, "SELECT id FROM detections WHERE capture_id=? AND (buck_id IS ? OR ? IS NULL)", keep["id"], d["buck_id"], d["buck_id"])
            if twin:
                op.delete("detections", d["id"])
            else:
                op.update("detections", d["id"], capture_id=keep["id"])
        for table, cols in (("bucks", ("hero_capture_id",)), ("buck_seasons", ("front_capture_id", "side_capture_id"))):
            for col in cols:
                for r in rows(con, f"SELECT id FROM {table} WHERE {col}=?", alt["id"]):
                    op.update(table, r["id"], **{col: keep["id"]})
        home = one(con, """SELECT e.* FROM encounters e JOIN encounter_captures ec ON ec.encounter_id=e.id WHERE ec.capture_id=? AND e.status='active'""", keep["id"])
        for e in rows(con, """SELECT e.* FROM encounters e JOIN encounter_captures ec ON ec.encounter_id=e.id WHERE ec.capture_id=? AND e.status='active'""", alt["id"]):
            left = one(con, """SELECT 1 FROM encounter_captures ec JOIN captures c ON c.id=ec.capture_id WHERE ec.encounter_id=? AND c.version_of IS NULL""", e["id"])
            if not left and home and home["id"] != e["id"]:  # the alternate file was never a second sighting
                fold_encounter(con, op, e, home)


# ---------- history, overview, analytics ----------

def history(con, buck_id=None, encounter_id=None, limit=60):
    where, args = "1", []
    if buck_id:
        where, args = "buck_id=?", [buck_id]
    elif encounter_id:
        where, args = "encounter_id=?", [encounter_id]
    return rows(con, f"SELECT id, at, action, summary, buck_id, encounter_id, undone_by FROM audit_log WHERE {where} ORDER BY id DESC LIMIT {limit}", *args)


def coverage(con):
    """Which days actually have imported photos, per camera."""
    return rows(con, f"""SELECT cam.id camera_id, cam.name camera, substr(c.ts,1,10) day, COUNT(*) photos FROM captures c JOIN cameras cam ON cam.id=c.camera_id
                         WHERE c.ts IS NOT NULL AND c.version_of IS NULL AND {HAS_FILE} GROUP BY 1, 3 ORDER BY 3""")


def activity(con, camera=None, buck=None, date_from=None, date_to=None):
    items = [s for s in sightings(con, buck) if (not camera or s["camera_id"] == camera)]
    light = {}
    for r in rows(con, """SELECT d.encounter_id, d.buck_id, a.light FROM detections d JOIN assets a ON a.capture_id=d.capture_id WHERE d.buck_id IS NOT NULL"""):
        light.setdefault((r["encounter_id"], r["buck_id"]), set()).add(r["light"])
    out = []
    for v in visits(con, items):
        day = v["first_seen"][:10]
        if (date_from and day < date_from) or (date_to and day > date_to):
            continue
        kinds = light.get((v["encounter_id"], v["buck_id"]), set()) - {"unknown"}
        out.append({"buck_id": v["buck_id"], "encounter_id": v["encounter_id"], "camera": v["camera"], "state": v["state"], "ai": v["state"] != "confirmed" and (v["source"] or "").startswith("ai"), "at": v["first_seen"], "until": v["last_seen"],
                    "season": v["season"], "light": "unknown" if not kinds else "both" if len(kinds) > 1 else kinds.pop()})
    out.sort(key=lambda v: v["at"])
    cov = [c for c in coverage(con) if (not camera or c["camera_id"] == camera) and not (date_from and c["day"] < date_from) and not (date_to and c["day"] > date_to)]
    return {"visits": out, "coverage": cov}


