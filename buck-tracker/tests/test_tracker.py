import hashlib
import io
import json
import stat
import sys
import time
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
sys.path.insert(0, str(Path(__file__).parent.parent))
import synthetic  # noqa: E402

from bucktracker import importer  # noqa: E402
from bucktracker.app import create_app  # noqa: E402
from bucktracker.db import season_label, season_of  # noqa: E402

REAL = Path(__file__).parent.parent
H = {"X-Buck-Tracker": "1"}


class Client:
    def __init__(self, data, app_dir):
        self.app = create_app(data, app_dir)
        self.store, self.c = self.app.store, self.app.test_client()

    def get(self, path, ok=200):
        r = self.c.get("/api/" + path)
        assert r.status_code == ok, r.data
        return r.json

    def send(self, method, path, body=None, ok=200):
        r = self.c.open("/api/" + path, method=method, json=body if body is not None else {}, headers=H)
        assert r.status_code == ok, r.data
        return r.json

    def post(self, path, body=None, ok=200):
        return self.send("POST", path, body, ok)

    def wait(self):
        for _ in range(1200):
            i = self.get("imports")[0]
            if i["status"] not in ("queued", "running"):
                assert i["status"] == "complete", i
                return i
            time.sleep(0.05)
        raise AssertionError("import did not finish")

    def bring(self, path, **kw):
        self.post("import/path", {"path": str(path), **kw})
        return self.wait()

    def buck(self, code):
        return self.get(f"bucks/{next(b['id'] for b in self.get('bucks') if b['code'] == code)}")

    def enc(self, code):
        for state in ("", "?state=merged", "?state=dismissed"):
            for e in self.get("encounters" + state)["encounters"]:
                if e["code"] == code:
                    return self.get(f"encounters/{e['id']}")


@pytest.fixture
def seeded(tmp_path):
    return Client(tmp_path / "data", synthetic.small_seed(tmp_path / "app"))


@pytest.fixture
def blank(tmp_path):
    (tmp_path / "app").mkdir()
    return Client(tmp_path / "data", tmp_path / "app")


@pytest.fixture
def full(seeded, tmp_path):
    seeded.bring(tmp_path / "app/source/tactacam-reveal-export.zip")
    return seeded


# ---------- seed ----------

def test_seed_is_provisional_before_archive(seeded):
    assert seeded.app.seed_problems == []
    s = seeded.get("state")
    assert s["seed"] == {"expected": 60, "present": 0, "damaged": 0}
    assert [b["code"] for b in s["bucks"]] == ["LO-A", "LO-B"]
    a = seeded.buck("LO-A")
    assert (a["confirmed"], a["probable"], a["identity"]) == (0, 1, "provisional")
    assert a["hero"]["asset"] is None
    assert s["unassigned"] == 4  # one review window, three historical groups
    assert s["queues"]["all"] == 3  # expected-but-absent frames never appear as photos


def test_archive_import_links_and_is_idempotent(seeded, tmp_path):
    path = tmp_path / "app/source/tactacam-reveal-export.zip"
    before = hashlib.sha256(path.read_bytes()).hexdigest()
    i = seeded.bring(path)
    assert (i["total"], i["imported"], i["damaged"], i["duplicate"], i["rejected"], i["catalogue_matched"]) == (60, 59, 1, 0, 0, 60)
    assert i["is_catalogued_archive"]
    assert seeded.get("state")["seed"] == {"expected": 60, "present": 60, "damaged": 1}
    again = seeded.bring(path)
    assert (again["imported"], again["duplicate"], again["damaged"]) == (0, 60, 0)
    assert seeded.get("photos")["total"] == 63
    assert hashlib.sha256(path.read_bytes()).hexdigest() == before
    with zipfile.ZipFile(path) as z:
        name = z.namelist()[4]
        hero = seeded.buck("LO-A")["hero"]
        assert hero["batch_frame_id"] == 5
        sha = next(v for v in hero["versions"] if v["width"] == 640)["sha256"]
        assert seeded.c.get(f"/media/original/{sha}").data == z.read(name)


def test_window_does_not_assign_every_frame(full):
    e = full.enc("W-01")
    assert len(e["photos"]) == 10
    assert {p["batch_frame_id"] for p in e["photos"] if any(a["buck_id"] for a in p["animals"])} == {2, 5}


def test_two_deer_in_one_photo(full):
    e = full.enc("W-03")
    shared = next(p for p in e["photos"] if p["batch_frame_id"] == 26)
    assert sorted(a["state"] for a in shared["animals"]) == ["probable", "unassigned"]
    bravo = next(c for c in e["candidates"]["bucks"] if c["code"] == "LO-B")
    assert any("different animal" in r for r in bravo["against"])


# ---------- import safety ----------

def test_hostile_and_broken_zip(blank, tmp_path):
    good, z = synthetic.jpeg(1, "x"), tmp_path / "bad.zip"
    link = zipfile.ZipInfo("link.jpg")
    link.external_attr = (stat.S_IFLNK | 0o777) << 16
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as f:
        f.writestr("../../evil.jpg", good)
        f.writestr("/abs.jpg", good)
        f.writestr("C:\\win.jpg", good)
        f.writestr("..\\up.jpg", good)
        f.writestr(link, "/etc/passwd")
        f.writestr("run.exe", b"MZ")
        f.writestr("bomb.jpg", b"\0" * 30_000_000)
        f.writestr("not-an-image.jpg", b"hello")
        f.writestr("weird name (1).jpg", good)
        f.writestr(synthetic.reveal_name("2024-12-25T05:17:08", 2).replace("12252024", "13452024"), synthetic.jpeg(2, "y"))
    i = blank.bring(z)
    assert (i["total"], i["rejected"], i["damaged"], i["imported"]) == (10, 7, 1, 2)
    assert not (tmp_path / "evil.jpg").exists() and not (tmp_path.parent / "evil.jpg").exists()
    assert len(blank.get(f"imports/{i['id']}/problems")) == 8
    q = blank.get("state")["queues"]
    assert (q["undated"], q["damaged"]) == (3, 1)
    kept = blank.get("photos?queue=damaged")["photos"][0]["asset"]["sha256"]
    assert blank.c.get(f"/media/original/{kept}").data == b"hello"
    (tmp_path / "junk.zip").write_bytes(b"PK nonsense")
    assert "not a readable ZIP" in blank.post("import/path", {"path": str(tmp_path / "junk.zip")}, 400)["error"]


def test_damaged_member_does_not_stop_import(blank, tmp_path):
    path = tmp_path / "x.zip"
    synthetic.write_zip(path, [(synthetic.reveal_name(f"2024-12-25T05:17:0{n}", n), synthetic.jpeg(n, n)) for n in range(1, 9, 3)])
    raw = bytearray(path.read_bytes())
    raw[2000] ^= 0xFF
    path.write_bytes(raw)
    i = blank.bring(path)
    assert (i["imported"], i["rejected"]) == (2, 1)


def test_upload_folder_and_cameras(blank):
    token = blank.post("import/begin")["token"]
    for n, cam in ((1, "100000000000042"), (2, "100000000000043")):
        name = synthetic.reveal_name("2025-11-02T06:00:00", n, cam)
        assert blank.c.post(f"/api/import/{token}/file?name=folder/{name}", data=synthetic.jpeg(n, n), headers=H).status_code == 200
    blank.post(f"import/{token}/run")
    assert blank.wait()["imported"] == 2
    cams = blank.get("state")["cameras"]
    assert {c["name"] for c in cams} == {"Camera 0042", "Camera 0043"}
    assert all("100000" not in c["source_id"] for c in cams)
    assert blank.get("state")["versions"] == 0  # same second on different cameras is not a duplicate
    assert not any((blank.store.root / "tmp").iterdir())


def test_filename_parsing():
    assert importer.parse_name("a/100000000000042-0-3-12252024051708-V-W1000878.JPG")[:2] == ("100000000000042", "2024-12-25T05:17:08")
    assert importer.parse_name("100000000000042-100-4-12272024175356-W1000036.JPG")[1] == "2024-12-27T17:53:56"
    assert importer.parse_name("Stand_2025-01-01T00-24-29.webp")[1] == "2025-01-01T00:24:29"
    assert importer.parse_name("IMG_0001.jpg")[1] is None
    assert season_label(season_of("2025-01-01T00:24:29", 7)) == "2024–25"
    assert season_of("2025-07-01", 7) == 2025


# ---------- identity work ----------

def test_season_record_persists_after_restart(full, tmp_path):
    a = full.buck("LO-A")
    front, side = (p["id"] for p in a["season_cards"][-3]["photos"][:2]) if a["season_cards"][-3]["photos"] else (None, None)
    full.send("PATCH", f"bucks/{a['id']}", {"nickname": "Old Alpha", "notes": "limps", "confidence": "moderate"})
    full.send("PUT", f"bucks/{a['id']}/seasons/2024", {"age_low": 3, "age_high": 4, "age_baseline": True, "front_capture_id": front, "side_capture_id": side, "body_notes": "deep chest"})
    again = Client(full.store.root, tmp_path / "app").buck("LO-A")
    assert (again["nickname"], again["notes"], again["confidence"]) == ("Old Alpha", "limps", "moderate")
    card = next(c for c in again["season_cards"] if c["season"] == 2024)
    assert (card["record"]["age_low"], card["record"]["age_high"], card["front"]["id"], card["side"]["id"]) == (3, 4, front, side)
    blank = next(c for c in again["season_cards"] if c["season"] == 2023)
    assert blank["confirmed"] == blank["probable"] == blank["imported_photos"] == 0 and blank["record"] is None


def test_age_only_carries_between_confirmed_seasons(full):
    a, h22 = full.buck("LO-A"), full.enc("H22")
    full.send("PUT", f"bucks/{a['id']}/seasons/2024", {"age_low": 4, "age_high": 5, "age_baseline": True})
    full.post(f"encounters/{h22['id']}/buck", {"buck_id": a["id"], "state": "probable"})
    card = lambda: next(c for c in full.buck("LO-A")["season_cards"] if c["season"] == 2022)  # noqa: E731
    assert card()["derived_age"] is None
    full.post(f"encounters/{h22['id']}/buck", {"buck_id": a["id"], "state": "confirmed"})
    assert card()["derived_age"] is None  # baseline season still unconfirmed
    full.post(f"encounters/{full.enc('W-01')['id']}/buck", {"buck_id": a["id"], "state": "confirmed"})
    assert card()["derived_age"] == {"low": 2, "high": 3, "from": "2024–25"}
    assert card()["record"] is None  # shown, never stored


def test_season_validation(full):
    a = full.buck("LO-A")
    url = f"bucks/{a['id']}/seasons/2024"
    for bad in ({"age_low": 5, "age_high": 3}, {"score_low": 120}, {"points_left": 4.5}, {"age_low": -1}, {"confidence": "certain"},
                {"front_capture_id": full.enc("H22")["photos"][0]["id"]}, {"front_capture_id": full.enc("W-02")["photos"][0]["id"]}, {"age_low": "nan"}):
        full.send("PUT", url, bad, 400)
    assert full.buck("LO-A")["season_cards"][-3]["record"] is None


def test_confirm_reject_undo(full):
    b, w = full.buck("LO-B"), full.enc("W-02")
    full.post(f"encounters/{w['id']}/buck", {"buck_id": b["id"], "state": "confirmed"})
    assert (full.buck("LO-B")["confirmed"], full.buck("LO-B")["probable"]) == (1, 1)
    full.post(f"encounters/{w['id']}/buck", {"buck_id": b["id"], "state": "rejected"})
    assert full.enc("W-02")["state"] == "unassigned"
    assert full.enc("W-02")["bucks"][0]["state"] == "rejected"
    h = full.get("history")
    full.post(f"history/{h[1]['id']}/undo", ok=400)  # must undo the newer one first
    full.post(f"history/{h[0]['id']}/undo")
    full.post(f"history/{h[1]['id']}/undo")
    assert (full.buck("LO-B")["confirmed"], full.buck("LO-B")["probable"]) == (0, 2)
    full.post(f"history/{h[1]['id']}/undo", ok=400)


def test_merge_split_history(full):
    a, b = full.buck("LO-A"), full.buck("LO-B")
    full.send("PUT", f"bucks/{b['id']}/seasons/2024", {"antler_notes": "wide"})
    full.post(f"bucks/{b['id']}/merge", {"into": a["id"]})
    assert full.buck("LO-A")["probable"] == 3
    old = full.buck("LO-B")
    assert old["status"] == "merged" and old["merged_target"]["code"] == "LO-A" and old["nickname"] == "Bravo"
    full.send("PATCH", f"bucks/{b['id']}", {"nickname": "x"}, 400)
    full.send("PATCH", f"bucks/{a['id']}", {"nickname": "Renamed since"})
    merge = next(h for h in full.get("history") if h["action"] == "merge")
    full.post(f"history/{merge['id']}/undo")
    assert (full.buck("LO-A")["probable"], full.buck("LO-B")["probable"], full.buck("LO-A")["nickname"]) == (1, 2, "Renamed since")
    new = full.post(f"bucks/{b['id']}/split", {"encounters": [full.enc("W-04")["id"]], "nickname": "Charlie"})["id"]
    assert full.get(f"bucks/{new}")["probable"] == 1 and full.buck("LO-B")["probable"] == 1


def test_cannot_merge_bucks_seen_together(full):
    a, b = full.buck("LO-A"), full.buck("LO-B")
    shared = next(p for p in full.enc("W-01")["photos"] if p["batch_frame_id"] == 2)
    second = next(x for x in shared["animals"] if x["state"] == "unassigned")
    full.post("photos/tag", {"ids": [shared["id"]], "buck_id": a["id"], "animal_id": second["id"]}, 400)
    full.post("photos/tag", {"ids": [shared["id"]], "buck_id": b["id"], "animal_id": second["id"]})
    e = full.enc("W-01")
    assert {x["code"] for x in e["bucks"]} == {"LO-A", "LO-B"}
    assert "same photo" in full.post(f"bucks/{b['id']}/merge", {"into": a["id"]}, 400)["error"]


def test_retag_moves_evidence(full):
    b, p = full.buck("LO-B"), next(p for p in full.enc("W-02")["photos"] if p["animals"])
    a = full.buck("LO-A")
    full.post("photos/tag", {"ids": [p["id"]], "buck_id": a["id"], "animal_id": p["animals"][0]["id"], "state": "confirmed", "box": {"x": .1, "y": .1, "w": .2, "h": .2}})
    states = {x["code"]: x["state"] for x in full.enc("W-02")["bucks"]}
    assert states == {"LO-A": "confirmed", "LO-B": "rejected"}
    assert full.buck("LO-B")["probable"] == b["probable"] - 1


def test_tagging_groups_visits(full):
    loose = [p for p in full.get("photos?queue=prior")["photos"] if p["batch_frame_id"] in (32, 33, 34, 50)]
    c = full.post("bucks", {"nickname": "New"})["id"]
    full.post("photos/tag", {"ids": [p["id"] for p in loose], "buck_id": c})
    assert full.get(f"bucks/{c}")["probable"] == 2  # three close frames are one visit
    assert full.get(f"bucks/{c}")["code"] == "B-001"
    full.post("photos/tag", {"ids": [loose[0]["id"]], "buck_id": c, "state": "confirmed"})
    assert full.get(f"bucks/{c}")["confirmed"] == 1
    assert len(full.get(f"photos?buck={c}")["photos"]) == 4  # retagging never duplicates


def test_encounter_split_merge_adjust(full):
    e = full.enc("W-01")
    cut = next(p for p in e["photos"] if p["batch_frame_id"] == 4)["id"]
    new = full.post(f"encounters/{e['id']}/split", {"capture_id": cut})["id"]
    first, second = full.enc("W-01"), full.get(f"encounters/{new}")
    assert (len(first["photos"]), len(second["photos"])) == (3, 7)
    assert first["bucks"][0]["code"] == second["bucks"][0]["code"] == "LO-A"
    full.post(f"encounters/{new}/merge", {"into": e["id"]})
    assert len(full.enc("W-01")["photos"]) == 10 and full.get(f"encounters/{new}")["status"] == "merged"
    full.send("PATCH", f"encounters/{e['id']}", {"end_ts": full.enc("W-02")["start_ts"]})
    assert len(full.enc("W-01")["photos"]) == 13  # frames 1-12 plus the not-yet-linked HD twin
    full.send("PATCH", f"encounters/{e['id']}", {"end_ts": e["start_ts"]}, 400)


def test_hd_twin_is_linked_only_after_review(full):
    v = full.get("matches")["versions"]
    assert len(v) == 1 and full.get("photos")["total"] == 63
    full.post(f"versions/{v[0]['id']}", {"accept": True})
    assert full.get("photos")["total"] == 62
    p = next(p for p in full.enc("W-01")["photos"] if p["batch_frame_id"] == 5)
    assert p["asset"]["width"] == 1920 and len(p["versions"]) == 2 and len(p["animals"]) == 1
    assert full.enc("H24-HD")["status"] == "merged"
    assert [p["encounter"]["code"] for p in full.get("matches")["proposals"]] == ["H26"]  # the Alpha suggestion is answered
    assert full.buck("LO-A")["probable"] == 1  # not a second sighting
    full.post(f"history/{full.get('history')[0]['id']}/undo")
    assert full.get("photos")["total"] == 63 and full.enc("H24-HD")["status"] == "active"


def test_proposals(full):
    m = {p["encounter"]["code"]: p for p in full.get("matches")["proposals"]}
    full.post(f"proposals/{m['H24-HD']['id']}", {"accept": False})
    full.post(f"proposals/{m['H26']['id']}", {"accept": True})
    assert full.get("matches")["proposals"] == []
    new = next(b for b in full.get("bucks") if b["code"] == "B-001")
    assert (new["probable"], new["confirmed"], new["seasons"]) == (2, 0, [2026, 2022])


def test_labels_queues_and_correction(full):
    ids = [p["id"] for p in full.get("photos?queue=prior&limit=300")["photos"]]
    full.post("photos/label", {"ids": ids, "label": "empty"})
    assert full.get("state")["queues"]["prior"] == 0
    full.post("photos/label", {"ids": ids, "label": "bogus"}, 400)
    full.post(f"history/{full.get('history')[0]['id']}/undo")
    assert full.get("state")["queues"]["prior"] == len(ids)
    old = full.get(f"photos/{ids[0]}")
    full.send("PATCH", f"photos/{ids[0]}", {"ts": "2024-12-31T01:02:03", "temperature_f": 41})
    p = full.get(f"photos/{ids[0]}")
    assert (p["ts"], p["ts_original"], p["temperature_f"]) == ("2024-12-31T01:02:03", old["ts"], 41)


def test_activity_counts_visits_not_photos(full):
    r = full.get("activity")
    assert len(r["visits"]) == 3
    assert {c["day"][:4] for c in r["coverage"]} == {"2022", "2024", "2026"}
    assert full.get("activity?from=2025-01-01")["visits"] == []


# ---------- backup, export, access ----------

def test_backup_restore(full, tmp_path):
    a = full.buck("LO-A")
    full.send("PATCH", f"bucks/{a['id']}", {"nickname": "Before"})
    made = full.post("backups")
    assert made["photos"] == 63 and made["missing"] == []
    full.send("PATCH", f"bucks/{a['id']}", {"nickname": "After"})
    full.post(f"backups/{made['name']}/restore")
    assert full.buck("LO-A")["nickname"] == "Before"
    (tmp_path / "other").mkdir()
    new = Client(tmp_path / "newpc", tmp_path / "other")
    r = new.c.post("/api/restore", data=Path(made["path"]).read_bytes(), headers=H)
    assert r.status_code == 200 and r.json["missing"] == 0
    assert new.buck("LO-A")["nickname"] == "Before" and new.get("photos")["total"] == 63
    assert new.post("verify") == {"checked": 63, "problems": []}
    raw = bytearray(Path(made["path"]).read_bytes())
    raw[len(raw) // 2] ^= 0xFF
    bad = new.c.post("/api/restore", data=bytes(raw), headers=H)
    assert bad.status_code == 400 and "Nothing was changed" in bad.json["error"]
    assert new.c.post("/api/restore", data=b"nope", headers=H).status_code == 400


def test_verify_finds_changed_original(full):
    p = next((full.store.root / "originals").rglob("*.jpg"))
    p.write_bytes(p.read_bytes()[:-5])
    assert full.post("verify")["problems"][0]["problem"] == "changed"


def test_exports(full):
    full.send("PATCH", f"bucks/{full.buck('LO-A')['id']}", {"nickname": "=1+1"})
    text = full.c.get("/api/export/sightings.csv").data.decode("utf-8-sig")
    assert "'=1+1" in text and text.count("\n") == 4
    d = json.loads(full.c.get("/api/export/data.json").data)
    assert len(d["captures"]) == 63 and d["audit_log"]
    assert full.c.get("/api/export/import-1.csv").data.decode("utf-8-sig").count("\n") == 61


def test_only_local_requests(full):
    assert full.c.get("/api/state", headers={"Host": "evil.example"}).status_code == 403
    assert full.c.post("/api/backups", json={}).status_code == 403
    assert full.c.get("/static/../app.py").status_code == 404
    assert full.c.get("/api/backups/..%2f..%2fbucktracker.sqlite3").status_code in (400, 404)
    assert full.c.get("/").status_code == 200


def test_thumbnails(full):
    for p in full.get("photos")["photos"]:
        assert full.c.get(f"/media/small/{p['asset']['sha256']}").status_code == 200


# ---------- the real starter package, when it is present on this computer ----------

@pytest.mark.skipif(not (REAL / "seed" / "source_manifest.json").exists(), reason="private starter data not present")
def test_real_seed_with_rehearsal_archive(tmp_path):
    app_dir = tmp_path / "app"
    app_dir.mkdir()
    synthetic.rehearse(REAL, app_dir)
    c = Client(tmp_path / "data", app_dir)
    assert c.app.seed_problems == []
    i = c.bring(app_dir / "source/tactacam-reveal-export.zip")
    assert (i["total"], i["imported"], i["damaged"], i["catalogue_matched"]) == (1000, 998, 2, 1000)
    assert c.bring(app_dir / "source/tactacam-reveal-export.zip")["duplicate"] == 1000
    with c.store.connect() as con:
        n = lambda q: con.execute(q).fetchone()[0]  # noqa: E731
        assert n("SELECT COUNT(*) FROM bucks") == 4
        assert n("SELECT COUNT(*) FROM encounters WHERE origin='prior_window'") == 37
        assert n("SELECT COUNT(DISTINCT capture_id) FROM detections d JOIN captures c ON c.id=d.capture_id WHERE c.batch_frame_id IS NOT NULL") == 119
        assert n("SELECT COUNT(*) FROM captures") == 1010
        assert n("SELECT COUNT(*) FROM encounter_bucks WHERE state='confirmed'") == 0
        assert n("SELECT COUNT(*) FROM version_links") >= 1
    for code, frame in (("LO-24A", 996), ("LO-24B", 465), ("LO-24C", 951), ("LO-24D", 171)):
        assert c.buck(code)["hero"]["batch_frame_id"] == frame


def test_upload_name_is_not_trusted(blank):
    token = blank.post("import/begin")["token"]
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("a.jpg", synthetic.jpeg(1, 1))
    assert blank.c.post(f"/api/import/{token}/file?name=../../x.zip", data=b.getvalue(), headers=H).status_code == 200
    blank.post(f"import/{token}/run")
    assert blank.wait()["imported"] == 1
    assert blank.c.post("/api/import/..%2f..%2fx/file?name=a.jpg", data=b"x", headers=H).status_code in (400, 404)


# ---------- life history ----------

def gallery(client, code="LO-A"):
    return next(b for b in client.get("bucks?gallery=1") if b["code"] == code)["gallery"]


def test_gallery_has_one_photo_per_season_oldest_first(full):
    a = full.buck("LO-A")
    assert "gallery" not in full.get("bucks")[0]
    assert [(g["label"], g["photo"]["identity"], g["record"]) for g in gallery(full)] == [("2024–25", "probable", None)]
    full.post(f"encounters/{full.enc('H22')['id']}/buck", {"buck_id": a["id"], "state": "confirmed"})
    ref = full.enc("H22")["photos"][0]
    full.post("photos/tag", {"ids": [ref["id"]], "buck_id": a["id"], "state": "confirmed"})
    full.send("PUT", f"bucks/{a['id']}/seasons/2020", {"points_total": 8})
    shown = gallery(full)
    assert [g["season"] for g in shown] == [2020, 2022, 2024]
    assert shown[0]["photo"] is None and shown[0]["record"]["points_total"] == 8  # known from a note, with no photo invented for it
    assert (shown[1]["photo"]["id"], shown[1]["photo"]["identity"]) == (ref["id"], "confirmed")
    assert shown[2]["record"] is None and shown[2]["derived_age"] is None


def test_best_photos_prefer_choice_then_confirmed_and_avoid_questions():
    from bucktracker.core import best_photos

    def t(i, q, state="probable", visit=1, doubt=None, readable=1):
        return {"id": i, "identity": state, "doubt": doubt, "encounter_id": visit, "readable": readable, "focus": {"quality": q}}
    items = [t(1, 90, doubt={"code": "X"}), t(2, 50), t(3, 60, visit=1), t(4, 40, visit=2), t(5, 10, "confirmed", visit=3), t(6, 99, "confirmed", readable=0)]
    ids = lambda *a: [x["id"] for x in best_photos(items, *a)]  # noqa: E731
    assert ids(None, None) == [5, 3, 4]  # the confirmed one, then the clearest of each other visit
    assert ids(None, 2) == [5, 2, 4]
    assert ids({"front_capture_id": 4, "side_capture_id": None}, None)[0] == 4
    assert ids(None, None, 6)[-1] == 6 and ids(None, None, 5)[-1] == 1


def test_each_photo_says_how_sure_the_match_is(full):
    a, b = full.buck("LO-A"), full.buck("LO-B")
    photos = [p for c in a["season_cards"] for p in c["photos"]]
    assert {p["identity"] for p in photos} == {"probable"} and not any(p["doubt"] for p in photos)
    with full.store.connect() as con:
        con.execute("INSERT INTO match_proposals(encounter_id, buck_id, from_buck_id, captures, source, rationale) VALUES (?,?,?,?,'test','r')",
                    (photos[0]["encounter_id"], b["id"], a["id"], str(photos[0]["id"])))
        con.commit()
    again = full.buck("LO-A")
    assert [p["doubt"]["code"] for c in again["season_cards"] for p in c["photos"] if p["doubt"]] == ["LO-B"]
    assert [q["code"] for q in again["leaving"]] == ["LO-B"]
    assert again["probable"] == a["probable"]  # a question changes nothing until it is answered
