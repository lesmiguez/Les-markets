"""The import queue: nothing submitted is ever lost, whatever happens while it waits or runs."""
import json
import os
import signal
import sqlite3
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import pytest
import synthetic
from test_tracker import H, Client, blank, seeded  # noqa: F401

from bucktracker import importer

ROOT = Path(__file__).parent.parent


def pack(path, first, n=8):
    synthetic.write_zip(path, [(synthetic.reveal_name(f"2025-01-{first % 27 + 1:02d}T05:{i:02d}:08", first * 100 + i), synthetic.jpeg(first * 100 + i, f"{first}-{i}")) for i in range(n)])
    return path


def settle(c, n):
    for _ in range(800):
        jobs = c.get("imports")
        if len(jobs) >= n and all(j["status"] not in ("queued", "running") for j in jobs):
            return jobs[::-1]
        time.sleep(0.05)
    raise AssertionError(c.get("imports"))


def upload(c, path, name=None, piece=4000, key=None):
    data, r = Path(path).read_bytes(), c.post("import/begin", {"key": key or name or Path(path).name})
    at = r["have"]
    while at < len(data):
        at = c.c.post(f"/api/import/{r['token']}/file?name={name or Path(path).name}&index=0&offset={at}", data=data[at:at + piece], headers=H).json["have"]
    return r["token"], len(data)


def test_many_zips_at_once_all_arrive_in_order(blank, tmp_path):
    with blank.store.maintenance:  # everything is submitted while something else is busy
        for n in range(1, 6):
            token, size = upload(blank, pack(tmp_path / f"{n}.zip", n))
            blank.post(f"import/{token}/run", {"bytes": size})
        waiting = blank.get("progress")["imports"]
        assert [j["source_name"] for j in waiting] == [f"{n}.zip" for n in range(1, 6)]
        assert [j["total"] for j in waiting] == [8] * 5
    jobs = settle(blank, 5)
    assert [(j["status"], j["imported"], j["processed"]) for j in jobs] == [("complete", 8, 8)] * 5
    assert blank.get("state")["queues"]["all"] == 40
    assert not any((blank.store.root / "inbox").iterdir())


def test_same_zip_and_same_photos_are_not_counted_twice(blank, tmp_path):
    a = pack(tmp_path / "a.zip", 1)
    mixed = tmp_path / "mixed.zip"
    with zipfile.ZipFile(a) as z, zipfile.ZipFile(mixed, "w") as out:
        for n in z.namelist()[:3]:
            out.writestr("other/" + n, z.read(n))
        out.writestr("new.jpg", synthetic.jpeg(999, "new"))
    for p in (a, a, mixed):
        token, _ = upload(blank, p)
        blank.post(f"import/{token}/run")
    one, two, three = settle(blank, 3)
    assert (one["imported"], two["imported"], two["duplicate"]) == (8, 0, 8)
    assert "already imported this same file" in two["message"] and not one["message"]
    assert (three["imported"], three["duplicate"]) == (1, 3)
    assert blank.get("state")["queues"]["all"] == 9


def test_bad_zip_is_reported_and_blocks_nothing(blank, tmp_path):
    (tmp_path / "bad.zip").write_bytes(b"PK broken")
    token, _ = upload(blank, tmp_path / "bad.zip")
    assert "not a readable ZIP" in blank.post(f"import/{token}/run", ok=400)["error"]
    token, _ = upload(blank, pack(tmp_path / "ok.zip", 1))
    blank.post(f"import/{token}/run")
    bad, ok = settle(blank, 2)
    assert (bad["source_name"], bad["status"], bad["can_retry"]) == ("bad.zip", "failed", False) and "readable" in bad["message"]
    assert (ok["status"], ok["imported"]) == ("complete", 8)


def test_upload_carries_on_after_a_dropped_connection(blank, tmp_path):
    z = pack(tmp_path / "a.zip", 1)
    data = z.read_bytes()
    r = blank.post("import/begin", {"key": "a"})
    send = lambda at, part: blank.c.post(f"/api/import/{r['token']}/file?name=a.zip&index=0&offset={at}", data=part, headers=H).json["have"]  # noqa: E731
    assert send(0, data[:5000]) == 5000
    assert send(0, data[:5000]) == 5000  # the answer was lost and the piece sent again: not added twice
    assert "didn't arrive complete" in blank.post(f"import/{r['token']}/run", {"bytes": len(data)}, 400)["error"]
    again = Client(blank.store.root, tmp_path / "app")  # the app was restarted
    assert again.post("import/begin", {"key": "a"}) == {"token": r["token"], "have": 5000}
    token, size = upload(again, z, key="a")
    again.post(f"import/{token}/run", {"bytes": size})
    assert settle(again, 1)[0]["imported"] == 8


SLOW = """
import sys, time
sys.path[:0] = [sys.argv[1], sys.argv[1] + '/tests']
from bucktracker import importer
from bucktracker.app import create_app
real = importer.store_photo
importer.store_photo = lambda *a, **k: (time.sleep(.02), real(*a, **k))[1]
c = create_app(sys.argv[2], sys.argv[3]).test_client()
with c.application.store.maintenance:
    for p in sys.argv[4:]:
        c.post('/api/import/path', json={'path': p}, headers={'X-Buck-Tracker': '1'})
time.sleep(60)
"""


def test_killed_half_way_then_finished_after_restart(tmp_path):
    (tmp_path / "app").mkdir()
    data, zips = tmp_path / "data", [pack(tmp_path / f"{n}.zip", n, 50) for n in (1, 2)]
    p = subprocess.Popen([sys.executable, "-c", SLOW, str(ROOT), str(data), str(tmp_path / "app"), *map(str, zips)])
    done = 0
    for _ in range(600):
        time.sleep(0.05)
        try:
            con = sqlite3.connect(f"file:{data / 'bucktracker.sqlite3'}?mode=ro", uri=True)
            done = con.execute("SELECT processed FROM imports WHERE id=1").fetchone()[0]
            con.close()
        except (sqlite3.Error, TypeError):
            continue
        if done:
            break
    os.kill(p.pid, signal.SIGTERM if os.name == "nt" else signal.SIGKILL)
    p.wait()
    assert 0 < done < 50
    c = Client(data, tmp_path / "app")
    jobs = settle(c, 2)
    assert [(j["status"], j["processed"], j["imported"], j["duplicate"]) for j in jobs] == [("complete", 50, 50, 0)] * 2
    with c.store.connect() as con:
        assert con.execute("SELECT COUNT(*), COUNT(DISTINCT name) FROM import_items WHERE import_id=1").fetchone()[:] == (50, 50)
    assert c.post("verify")["problems"] == []


def test_failure_keeps_the_file_and_continue_finishes(blank, tmp_path, monkeypatch):
    real, count = importer.store_photo, [0]

    def full(*a, **k):
        count[0] += 1
        if count[0] > 25:
            raise OSError(28, "No space left on device")
        return real(*a, **k)
    monkeypatch.setattr(importer, "store_photo", full)
    token, _ = upload(blank, pack(tmp_path / "big.zip", 1, 45), piece=1 << 20)
    blank.post(f"import/{token}/run")
    job = settle(blank, 1)[0]
    assert job["status"] == "failed" and job["can_retry"] and "out of free space" in job["message"]
    assert job["processed"] == job["imported"] == 20  # exactly what was saved
    monkeypatch.setattr(importer, "store_photo", real)
    blank.post(f"imports/{job['id']}/retry")
    job = settle(blank, 1)[0]
    assert (job["status"], job["processed"], job["imported"], job["duplicate"]) == ("complete", 45, 45, 0)
    assert not any((blank.store.root / "inbox").iterdir())


def test_remove_waiting_and_running(blank, tmp_path, monkeypatch):
    real = importer.store_photo
    monkeypatch.setattr(importer, "store_photo", lambda *a, **k: (time.sleep(.01), real(*a, **k))[1])
    with blank.store.maintenance:
        for n in (1, 2, 3):
            token, _ = upload(blank, pack(tmp_path / f"{n}.zip", n, 60), piece=1 << 20)
            blank.post(f"import/{token}/run")
    for _ in range(400):
        if blank.get("progress")["imports"][0]["processed"]:
            break
        time.sleep(.02)
    blank.post("imports/2/remove")
    blank.post("imports/1/remove")
    a, b, c = settle(blank, 3)
    assert (a["status"], b["status"], b["processed"], c["status"], c["imported"]) == ("cancelled", "cancelled", 0, "complete", 60)
    assert 0 < a["imported"] < 60  # what had arrived stays
    for _ in range(100):
        if not any((blank.store.root / "inbox").iterdir()):
            break
        time.sleep(.05)
    assert not any((blank.store.root / "inbox").iterdir())
    blank.post("imports/3/remove", ok=400)


def test_decisions_are_not_held_up_by_a_long_import(blank, tmp_path, monkeypatch):
    real = importer.store_photo
    monkeypatch.setattr(importer, "store_photo", lambda *a, **k: (time.sleep(.01), real(*a, **k))[1])
    blank.post("import/path", {"path": str(pack(tmp_path / "1.zip", 1, 59))})
    blank.post("import/path", {"path": str(pack(tmp_path / "2.zip", 2, 59))})
    while not blank.get("progress")["imports"][0]["processed"]:
        time.sleep(.02)
    blank.post("bucks", {"nickname": "Test"})
    assert blank.get("progress")["imports"], "the decision had to wait for the imports to end"
    settle(blank, 2)


def test_restore_waits_for_the_queue(blank, tmp_path):
    blank.bring(pack(tmp_path / "1.zip", 1))
    name = blank.post("backups")["name"]
    with blank.store.maintenance:
        blank.post("import/path", {"path": str(pack(tmp_path / "2.zip", 2))})
        assert "still being imported" in blank.post(f"backups/{name}/restore", ok=400)["error"]
    assert settle(blank, 2)[1]["imported"] == 8
    blank.post(f"backups/{name}/restore")
    assert blank.get("state")["queues"]["all"] == 8


def test_old_data_opens_with_everything_intact(seeded, tmp_path):
    """A version 2 file gains the queue columns; bucks, seasons and pending changes stay as they were."""
    before = {k: seeded.get(k) for k in ("bucks", "matches", "history")}
    con = sqlite3.connect(seeded.store.root / "bucktracker.sqlite3")
    con.executescript("ALTER TABLE imports DROP COLUMN sources; ALTER TABLE imports DROP COLUMN attempts;"
                      "DROP TABLE weather; ALTER TABLE cameras DROP COLUMN latitude; ALTER TABLE cameras DROP COLUMN longitude; DROP TABLE comparisons; ALTER TABLE tracks DROP COLUMN skipped_at; ALTER TABLE detections DROP COLUMN skipped_at; ALTER TABLE animals DROP COLUMN view; ALTER TABLE animals DROP COLUMN detail; DROP TABLE apart; ALTER TABLE animals DROP COLUMN wide; ALTER TABLE animals DROP COLUMN lines; DROP TABLE held; PRAGMA user_version=2;")
    con.execute("INSERT INTO imports(source_name,status,started_at,total,processed) VALUES('old.zip','running','2025-01-01T00:00:00',9,4)")
    con.commit()
    con.close()
    c = Client(seeded.store.root, tmp_path / "app")
    assert json.dumps({k: c.get(k) for k in before}) == json.dumps(before)
    job = c.get("imports")[0]
    assert job["status"] == "failed" and "Add the file again" in job["message"] and not job["can_retry"]


def test_import_goes_before_sorting(tmp_path, monkeypatch):
    pytest.importorskip("onnxruntime")
    from test_sorting import BUCK, Fake, shot, sort
    import numpy as np

    from bucktracker import vision
    monkeypatch.setattr(vision, "Engine", Fake)
    Fake.seen, Fake.delay = [], 0.05
    models = tmp_path / "app" / "models"
    models.mkdir(parents=True)
    for f in vision.FILES[:2]:
        (models / f).touch()
    np.savez(models / vision.FILES[2], version="test", th_likely=0.0, th_balanced=-.4, th_cautious=-1.3, mean_body=np.zeros(384), mean_head=np.zeros(384))
    c = Client(tmp_path / "data", tmp_path / "app")
    for f in range(3):
        for i in range(30 if not f else 5):
            shot(tmp_path / f"f{f}", f * 1000 + i * 20, (1, BUCK))
    c.bring(tmp_path / "f0")
    while not c.get("scan")["sorted"]:
        time.sleep(.02)
    c.post("import/path", {"path": str(tmp_path / "f1")})
    c.post("import/path", {"path": str(tmp_path / "f2")})
    jobs = settle(c, 3)
    assert [j["imported"] for j in jobs] == [30, 5, 5]
    assert c.get("scan")["left"] > 15, "imports should not wait for sorting to finish"
    sort(c)
    assert c.get("scan")["sorted"] == 40
