"""Automatic sorting, naming and learning, with a stand-in for the two large models.

Test photos carry painted squares: position is where a deer stands, red says which deer, green says how buck-like.
"""
import json
import time
from datetime import datetime, timedelta

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("onnxruntime")
import synthetic  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402
from test_tracker import Client  # noqa: E402

from bucktracker import identity, likeness, teach, vision  # noqa: E402

T0 = datetime(2024, 12, 1, 18, 0)
BUCK, MAYBE, DOE = 250, 150, 60


def pieces(who, seed):
    """Antler pieces of deer `who`: the same for him every time, apart from a little noise."""
    v = np.random.default_rng(who).normal(0, 1, (32, 64)) + np.random.default_rng(seed + 1000).normal(0, .3, (32, 64))
    return v.astype(np.float16).tobytes() + np.arange(32, dtype=np.uint8).tobytes()


class Fake(vision.Weights):
    seen, delay, closer = [], 0, 0

    def __init__(self, folder, threads=None):
        super().__init__(folder)

    def analyse(self, im):
        time.sleep(Fake.delay)
        a, out = np.asarray(im.convert("RGB").resize((640, 480)), int), []
        Fake.seen.append(im.size)
        for x in (100, 400):
            r, g, b = a[240:260, x + 40:x + 60].mean((0, 1))
            if b < 200:
                continue
            who = round(r / 40)
            look = np.random.default_rng(len(Fake.seen)).normal(0, .02, 768)
            look[[who, 384 + who]] += 1
            buck = {BUCK: 2.0, MAYBE: -.5, DOE: -4.0}[min((BUCK, MAYBE, DOE), key=lambda v: abs(v - g))]
            out.append(dict(x=x / 640, y=.4, w=.16, h=.3, hx=x / 640, hy=.4, hw=.08, hh=.1, det=.9, kind="deer", buck=buck, size=2.0 if who else 0.0, quality=buck + im.width / 640, look=vision.pack(look)))
        return out


def look(engine, im, a):
    """A closer look at the painted deer: his own pieces and his own lines, with a little noise."""
    x = round(a["x"] * 640)
    who = round(np.asarray(im.convert("RGB").resize((640, 480)), int)[240:260, x + 40:x + 60, 0].mean() / 40)
    Fake.closer += 1
    r, n = np.random.default_rng(who + 50), np.random.default_rng(Fake.closer + 5000)
    spots = np.clip(r.integers(14, 82, (2, 60)) + n.integers(-1, 2, (2, 60)), 0, 95)
    return pieces(who, Fake.closer), np.vstack([spots, r.integers(0, 256, 60), np.full(60, 200)]).astype(np.uint8).tobytes()


def shot(folder, minute, *deer, seq=[0], size=(640, 480)):
    seq[0] += 1
    im = Image.new("RGB", (640, 480), (30, 30, 30))
    d = ImageDraw.Draw(im)
    for x, (who, level) in zip((100, 400), deer):
        d.rectangle([x, 200, x + 100, 340], fill=(who * 40, level, 250))
    d.text((5, 5), str(seq[0]), fill="white")
    folder.mkdir(exist_ok=True)
    im.resize(size).save(folder / synthetic.reveal_name((T0 + timedelta(minutes=minute)).isoformat(), seq[0]), quality=95)


@pytest.fixture
def make(tmp_path, monkeypatch):
    monkeypatch.setattr(vision, "Engine", Fake)
    monkeypatch.setattr(likeness, "look", look)
    full_lesson = teach.lesson
    monkeypatch.setattr(teach, "lesson", lambda *a, **k: full_lesson(*a, **{**k, "steps": 10}))  # short lessons: painted squares are easy
    Fake.seen, Fake.delay, Fake.closer = [], 0, 0

    def go(app=None):
        app = app or tmp_path / "app"
        (app / "models").mkdir(parents=True, exist_ok=True)
        for f in vision.FILES[:2]:
            (app / "models" / f).touch()
        np.savez(app / "models" / vision.FILES[2], version="test", th_likely=0.0, th_balanced=-.4, th_cautious=-1.3, mean_body=np.zeros(384), mean_head=np.zeros(384),
                 detail_mean=np.zeros(384), detail_V=np.eye(384, 64))
        return Client(tmp_path / "data", app)
    return go


def sort(c):
    for _ in range(600):
        s = c.get("scan")
        if s["state"] in ("idle", "failed", "paused") and (not s["left"] or s["state"] != "idle"):
            assert s["state"] != "failed", s
            return s
        time.sleep(.05)
    raise AssertionError(s)


def visits(c, folder, plan):
    """One visit per item, an hour apart, two photos each."""
    for n, deer in enumerate(plan):
        for k in (0, 2):
            shot(folder, 60 * n + k, *deer)
    c.bring(folder)
    sort(c)


def undo(c):
    h = c.get("history")
    c.post(f"history/{(h if isinstance(h, list) else h['entries'])[0]['id']}/undo")


def open_(c, extra=""):
    return c.get("sightings?tier=buck&limit=300" + extra)["tracks"]


def test_sorts_once_and_keeps_two_bucks_apart(make, tmp_path):
    c = make()
    visits(c, tmp_path / "in", [[(1, BUCK), (2, BUCK)], [(1, BUCK)], [(3, MAYBE)], [(4, DOE)], []])
    s = c.get("state")
    assert {k: v for k, v in s["queues"].items() if k.startswith("tray")} == {"tray_buck": 4, "tray_possible": 2, "tray_deer": 2, "tray_other": 0, "tray_empty": 2, "tray_unsorted": 0}
    assert s["sightings"] == {"identify": 3, "check": 1, "unsure": 0}
    assert sorted(t["photos_n"] for t in open_(c)) == [2, 2, 2]
    assert len(Fake.seen) == 10
    shared = [e for e in c.get("encounters")["encounters"] if len(c.get(f"encounters/{e['id']}")["deer"]) == 2]
    assert len(shared) == 1
    c.bring(tmp_path / "in")
    sort(c)
    assert len(Fake.seen) == 10  # duplicates are neither stored nor sorted again


def test_pause_survives_restart_and_resumes(make, tmp_path):
    c = make()
    Fake.delay = .05
    for n in range(40):
        shot(tmp_path / "in", n * 60, (1, BUCK))
    c.bring(tmp_path / "in")
    while len(Fake.seen) < 3:
        time.sleep(.01)
    c.post("scan/pause")
    assert sort(c)["state"] == "paused"
    done = len(Fake.seen)
    assert 3 <= done < 40
    Fake.delay = 0
    c = make()
    assert c.get("scan")["state"] == "paused"
    c.post("scan/resume")
    sort(c)
    assert len(Fake.seen) == 40


def test_answers_undo_and_stay_fixed(make, tmp_path):
    c = make()
    visits(c, tmp_path / "in", [[(1, BUCK), (2, BUCK)], [(1, BUCK)]])
    b = c.post("bucks", {"nickname": "One"})["id"]
    t = open_(c)[0]
    c.post(f"sightings/{t['id']}", {"answer": "buck", "buck_id": b, "state": "confirmed"})
    assert c.get(f"bucks/{b}")["confirmed"] == 1
    c.send("PATCH", "settings", {"sensitivity": "likely"})
    c.send("PATCH", "settings", {"sensitivity": "cautious"})
    d = c.get(f"sightings/{t['id']}")
    assert (d["status"], d["buck_id"]) == ("buck", b)
    c2 = [x for x in open_(c)][0]
    c.post(f"sightings/{c2['id']}", {"answer": "not_him", "buck_id": b})
    assert b not in [s["buck_id"] for s in c.get(f"sightings/{c2['id']}")["suggestions"]]
    undo(c)
    assert b in [s["buck_id"] for s in c.get(f"sightings/{c2['id']}")["suggestions"]]


def test_learns_and_only_recommends_after_proof(make, tmp_path):
    c = make()
    plan = [[(1 + n % 3, BUCK)] for n in range(18)] + [[(1, BUCK)], [(6, BUCK)]]
    visits(c, tmp_path / "in", plan)
    bucks = [c.post("bucks", {"nickname": f"B{n}"})["id"] for n in range(3)]
    tracks = sorted(open_(c), key=lambda t: t["start_ts"])
    assert len(tracks) == 20
    for n, t in enumerate(tracks[:18]):
        if n == 9:
            assert not c.get(f"sightings/{tracks[18]['id']}")["sure"]  # too little proof so far
        c.post(f"sightings/{t['id']}", {"answer": "buck", "buck_id": bucks[n % 3], "state": "confirmed"})
    learned = c.get("learning")
    assert (learned["tested"], learned["first"]) == (18, 18)
    assert learned["margin"] is not None
    known, stranger = (c.get(f"sightings/{t['id']}") for t in tracks[18:])
    assert known["sure"] and known["suggestions"][0]["buck_id"] == bucks[0]
    assert not stranger["sure"]


def test_full_resolution_copy_joins_its_request(make, tmp_path):
    c = make()
    shot(tmp_path / "in", 0, (1, BUCK), seq=(q := [500]))
    c.bring(tmp_path / "in")
    sort(c)
    want = c.get("downloads")
    assert len(want) == 1
    c.post("downloads", {"ids": [want[0]["id"]], "state": "requested"})
    small = next((tmp_path / "in").iterdir())
    (tmp_path / "hd").mkdir()
    Image.open(small).resize((1920, 1440)).save(tmp_path / "hd" / small.name, quality=95)
    c.bring(tmp_path / "hd")
    sort(c)
    assert c.get("downloads") == []
    assert c.get("photos")["total"] == 1
    assert Fake.seen[-1] == (1920, 1440)  # sorted again because the new file is sharper
    assert c.get("state")["sightings"]["identify"] == 1
    assert q


def test_pending_change_waits_for_a_person(make, tmp_path):
    app = synthetic.small_seed(tmp_path / "app")
    (app / "seed" / "pending_changes.json").write_text(json.dumps({"changes": [{"title": "t", "encounter": "W-01", "from": "LO-A", "to": "LO-B", "frames": [2], "reason": "r", "pairs": [[2, 15, 5]]}]}))
    c = make(app)
    tagged = lambda: {p["batch_frame_id"] for p in c.enc("W-01")["photos"] if any(a["buck_id"] == c.buck("LO-B")["id"] for a in p["animals"])}  # noqa: E731
    p = [x for x in c.get("matches")["proposals"] if x["pairs"]]
    assert len(p) == 1 and tagged() == set()
    c.post(f"proposals/{p[0]['id']}", {"accept": True})
    assert tagged() == {2}
    undo(c)
    assert tagged() == set() and len([x for x in c.get("matches")["proposals"] if x["pairs"]]) == 1
    assert len([x for x in make(app).get("matches")["proposals"] if x["pairs"]]) == 1


def test_restoring_an_older_backup_still_brings_pending_changes(make, tmp_path):
    app = synthetic.small_seed(tmp_path / "app")
    old = make(app)
    name = old.post("backups")["name"]
    (app / "seed" / "pending_changes.json").write_text(json.dumps({"changes": [{"title": "t", "encounter": "W-01", "from": "LO-A", "to": "LO-B", "frames": [2], "reason": "r", "pairs": [[2, 15, 5]]}]}))
    old.post(f"backups/{name}/restore")
    assert len([x for x in old.get("matches")["proposals"] if x["pairs"]]) == 1


def test_merging_bucks_moves_their_sightings(make, tmp_path):
    c = make()
    visits(c, tmp_path / "in", [[(1, BUCK)], [(1, BUCK)]])
    a, b = (c.post("bucks", {"nickname": n})["id"] for n in "AB")
    for t, who in zip(open_(c), (a, b)):
        c.post(f"sightings/{t['id']}", {"answer": "buck", "buck_id": who, "state": "confirmed"})
    c.post(f"bucks/{a}/merge", {"into": b, "reason": "same"})
    with c.app.store.connect() as con:
        assert {r[0] for r in con.execute("SELECT buck_id FROM tracks")} == {b}
    undo(c)
    with c.app.store.connect() as con:
        assert {r[0] for r in con.execute("SELECT buck_id FROM tracks")} == {a, b}


def test_without_models_the_catalogue_still_works(tmp_path):
    (tmp_path / "app").mkdir()
    c = Client(tmp_path / "data", tmp_path / "app")
    assert "models" in c.get("scan")["problem"]
    shot(tmp_path / "in", 0, (1, BUCK))
    assert c.bring(tmp_path / "in")["imported"] == 1
    assert c.get("sightings")["tracks"] == [] and identity.ENOUGH >= 12


def test_one_antlered_looking_photo_does_not_make_a_buck_visit(make, tmp_path):
    from bucktracker import db, scan
    assert scan.plain([{"buck": 2.0}], 0) and scan.plain([{"buck": 2.0}, {"buck": 1.0}, {"buck": -1.0}, {"buck": -9}], 0)
    assert not scan.plain([{"buck": 2.0}, {"buck": -1.5}, {"buck": -1.5}], 0)  # a doe with her ears up, once
    c = make()
    for visit, who in enumerate((1, 2)):
        for k in range(3):
            shot(tmp_path / "in", 60 * visit + k, (who, BUCK))
    c.bring(tmp_path / "in")
    sort(c)
    w = c.app.scanner.weights
    with c.store.write() as con:
        one, two = [t["id"] for t in db.rows(con, "SELECT id FROM tracks WHERE tier='buck' ORDER BY start_ts")]
        for t in (one, two):  # sorted before the rule existed: two of three photos show no antlers
            con.execute("UPDATE animals SET buck=-1.5 WHERE track_id=? AND id NOT IN (SELECT MIN(id) FROM animals WHERE track_id=?)", (t, t))
        con.execute("UPDATE tracks SET fixed=1 WHERE id=?", (two,))  # a person has dealt with this one
        con.execute("UPDATE settings SET value='' WHERE key='screened'")
        assert scan.screen(con, w) == 1 and scan.screen(con, w) == 0
        assert {t["id"]: t["tier"] for t in db.rows(con, "SELECT id, tier FROM tracks")} == {one: "possible", two: "buck"}
    assert len(open_(c)) == 1  # the other is with the unlikely deer, not gone
