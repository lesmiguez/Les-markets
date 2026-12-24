"""One-time load of the preliminary catalogue. Prior findings stay provisional: nothing here is human-confirmed."""
import hashlib
import json
from pathlib import Path

from .db import insert, now, one
from .importer import parse_name, store_photo

FILES = ("batch01_catalogue.json", "source_manifest.json", "historical_hypotheses.json")
CONFIDENCE = {"Anchor": "moderate", "Probable": "unrated"}


def available(app_dir):
    return all((Path(app_dir) / "seed" / f).exists() for f in FILES)


def loaded(con):
    return bool(one(con, "SELECT id FROM seed_records LIMIT 1"))


def load(store, con, app_dir):
    """Must run inside a transaction. Returns a list of problems (empty when everything verified)."""
    app_dir = Path(app_dir)
    problems, docs, at = [], {}, now()
    for f in FILES:
        raw = (app_dir / "seed" / f).read_bytes()
        docs[f] = json.loads(raw)
        insert(con, "seed_records", name=f, sha256=hashlib.sha256(raw).hexdigest(), content=raw.decode("utf-8"), loaded_at=at)
    cat, man, hyp = (docs[f] for f in FILES)
    setup_file = app_dir / "seed" / "setup.json"
    setup = json.loads(setup_file.read_text("utf-8")) if setup_file.exists() else {}

    cam_name = man["archive"]["original_camera_label"]
    first = Path(man["archive_frames"][0]["archive_member"]).name
    cam = insert(con, "cameras", name=cam_name, source_id=parse_name(first)[0], location=setup.get("location", ""))

    refs = {r for e in cat["events"] for r in e["refs"]}
    frame = {}
    for f in man["archive_frames"]:
        name = Path(f["archive_member"]).name
        ts = f["export_filename_timestamp"]
        if parse_name(name)[1] != ts:
            problems.append(f"Timestamp mismatch for frame {f['batch_frame_id']}")
        frame[f["batch_frame_id"]] = insert(
            con, "captures", camera_id=cam, ts=ts, ts_raw=parse_name(name)[2], ts_source=f["timestamp_source"], batch_id=cat["batch_id"],
            batch_frame_id=f["batch_frame_id"], expected_sha256=f["sha256"], expected_name=name,
            screening="prior_evidence" if f["batch_frame_id"] in refs else "prior_unlabelled")
    when = {i["id"]: i["datetime"] for i in cat["index"]}

    buck, review = {}, None
    for p in cat["profiles"]:
        if p["id"] == "REVIEW":
            review = p
            continue
        buck[p["id"]] = insert(con, "bucks", code=p["id"], nickname=p["name"], color=p["color"], traits=p["traits"], origin="prior_catalogue",
                               prior_match=p["match"], prior_cross=p["cross"], hero_capture_id=frame[p["hero"]], created_at=at)

    for n, e in enumerate(cat["events"], 1):
        enc = insert(con, "encounters", code=f"W-{n:02d}", camera_id=cam, start_ts=when[e["first"]], end_ts=when[e["last"]],
                     origin="prior_window", prior_confidence=e["confidence"], notes=e["note"], created_at=at)
        for i in range(e["first"], e["last"] + 1):
            insert(con, "encounter_captures", encounter_id=enc, capture_id=frame[i], is_reference=int(i in e["refs"]))
        b = None if e["profile"] == review["id"] else buck[e["profile"]]
        if b:
            insert(con, "encounter_bucks", encounter_id=enc, buck_id=b, state="probable", confidence=CONFIDENCE.get(e["confidence"], "unrated"),
                   rationale=e["note"], source="prior_catalogue", updated_at=at)
        for i in e["refs"]:
            insert(con, "detections", capture_id=frame[i], encounter_id=enc, buck_id=b, state="probable" if b else "unassigned",
                   source="prior_catalogue", created_at=at)
        for i in setup.get("extra_animals", []):
            if i["window"] == n:
                insert(con, "detections", capture_id=frame[i["frame"]], encounter_id=enc, state="unassigned", note=i["note"],
                       source="prior_catalogue", created_at=at)

    # Historical originals: verified byte-for-byte, kept as separate unassigned encounters.
    group = {}
    for h in man["historical_originals"]:
        path = app_dir / h["file"]
        if not path.exists():
            problems.append(f"Missing historical photo {path.name}")
            continue
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != h["sha256"]:
            problems.append(f"{path.name} does not match its recorded checksum")
        _, _, _, cid, _, _ = store_photo(store, con, data, path.name, camera_id=cam, screening="prior_evidence", stamp={
            "ts": h["camera_stamp_time"], "raw": h["camera_stamp_time"], "source": h["timestamp_source"]})
        con.execute("UPDATE captures SET notes=? WHERE id=?", (h["notes"], cid))
        group.setdefault(h["historical_group"], []).append((h["camera_stamp_time"], cid))
    enc = {}
    notes = {c["group"]: f"{c['state'][:1].upper()}{c['state'][1:]}. {c['rationale']}" for c in hyp["comparisons"] if "group" in c}
    for g, items in group.items():
        items.sort()
        enc[g] = insert(con, "encounters", code=g, camera_id=cam, start_ts=items[0][0], end_ts=items[-1][0], origin="historical",
                        prior_confidence="Unassigned", notes=notes.get(g, ""), created_at=at)
        for _, cid in items:
            insert(con, "encounter_captures", encounter_id=enc[g], capture_id=cid, is_reference=1)
            insert(con, "detections", capture_id=cid, encounter_id=enc[g], state="unassigned", source="prior_catalogue", created_at=at)
    for c in hyp["comparisons"]:
        common = dict(prior_state=c["state"], rationale=c["rationale"], source="prior_catalogue")
        if "groups" in c and all(g in enc for g in c["groups"]):
            insert(con, "match_proposals", encounter_id=enc[c["groups"][1]], other_encounter_id=enc[c["groups"][0]], **common)
        elif "candidate_profile" in c and c["group"] in enc:
            insert(con, "match_proposals", encounter_id=enc[c["group"]], buck_id=buck[c["candidate_profile"]], **common)
    return problems


PENDING = "pending_changes.json"


def load_pending(con, app_dir):
    """Proposed identity changes that wait for a person. Added once, to new and existing catalogues alike."""
    path = Path(app_dir) / "seed" / PENDING
    if not path.exists() or not loaded(con) or one(con, "SELECT id FROM seed_records WHERE name=?", PENDING):
        return
    raw = path.read_bytes()
    insert(con, "seed_records", name=PENDING, sha256=hashlib.sha256(raw).hexdigest(), content=raw.decode("utf-8"), loaded_at=now())

    def cap(frame):
        return one(con, "SELECT id FROM captures WHERE batch_frame_id=?", frame)["id"]
    for c in json.loads(raw)["changes"]:
        was, new = (one(con, "SELECT id FROM bucks WHERE code=? AND status='active'", c[k]) for k in ("from", "to"))
        e = one(con, "SELECT id FROM encounters WHERE code=? AND status='active'", c["encounter"])
        frames = [cap(f) for f in c["frames"]]
        tagged = was and [f for f in frames if one(con, "SELECT id FROM detections WHERE capture_id=? AND buck_id=? AND state='probable'", f, was["id"])]
        if e and new and tagged:  # skipped if someone has already changed or confirmed these photos
            insert(con, "match_proposals", encounter_id=e["id"], buck_id=new["id"], from_buck_id=was["id"], captures=",".join(map(str, tagged)),
                   pairs=";".join(f"{cap(a)}|{cap(b)}|{cap(d)}" for a, b, d in c["pairs"]), prior_state=c["title"], rationale=c["reason"], source="photo_review")


def status(con):
    """How much of the catalogued archive is actually on this computer."""
    total, present = con.execute("""SELECT COUNT(*), COUNT(a.id) FROM captures c LEFT JOIN assets a ON a.capture_id=c.id AND a.sha256=c.expected_sha256
                                    WHERE c.expected_sha256 IS NOT NULL""").fetchone()
    damaged = con.execute("""SELECT COUNT(*) FROM assets a JOIN captures c ON c.expected_sha256=a.sha256 WHERE a.decode_status<>'ok'""").fetchone()[0]
    return {"expected": total, "present": present, "damaged": damaged}


def expected_archive_sha(con):
    r = one(con, "SELECT content FROM seed_records WHERE name='source_manifest.json'")
    return json.loads(r["content"])["archive"]["sha256"] if r else None


