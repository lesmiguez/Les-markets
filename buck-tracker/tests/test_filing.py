"""Filing by itself: what the app may file, how it is marked, and that people always have the last word."""
import json

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("onnxruntime")
from test_catalog import TRACK, WHO, deer, ids, say, step_back  # noqa: E402
from test_sorting import BUCK, make, pieces, sort, visits  # noqa: E402,F401

from bucktracker import db, likeness, organise, rack, teach  # noqa: E402

SURE = WHO + 1


@pytest.fixture
def camp(make, tmp_path, monkeypatch):  # noqa: F811
    """Buck 1 in visits 0, 1 and 2, buck 2 in 3 and 4, both together in one more (deer 5 and 6), a small one in 7 and 8, and two others once each."""
    monkeypatch.setattr(likeness, "PEOPLE", 3)
    monkeypatch.setattr(organise, "CERTAIN", -.2)  # so few deer can't look unusually alike
    c = make()
    visits(c, tmp_path / "in", [[(1, BUCK)], [(1, BUCK)], [(1, BUCK)], [(2, BUCK)], [(2, BUCK)], [(1, BUCK), (2, BUCK)], [(0, BUCK)], [(0, BUCK)], [(3, BUCK)], [(4, BUCK)]])
    return c


def run(c):
    c.app.scanner.weights.like.refresh(c.store)
    return organise.run(c.store, c.app.scanner.weights)


def filed(c):
    """{visit: (buck, how it is marked)}"""
    d = deer(c)
    return {n: {(d[i][WHO], d[i][SURE]) for i in ids(c, n)} for n in range(11)}


def test_confident_visits_are_filed_as_new_bucks_and_never_called_confirmed(camp):
    f = filed(camp)
    one, two = f[0], f[3]
    assert one == f[1] == f[2] and two == f[4] and one != two and {*f[5], *f[6]} == one | two
    assert {how for v in f.values() for who, how in v if who} == {2}
    assert f[7] == f[8] == f[9] == f[10] == {(0, 0)}  # small racks and deer seen once stay out
    k = camp.get("catalog")
    assert sorted(b["name"] for b in k["bucks"]) == ["New buck 1", "New buck 2"] and all(b["new"] for b in k["bucks"])
    with camp.store.connect() as con:
        assert not db.one(con, "SELECT id FROM encounter_bucks WHERE state='confirmed'") and not db.one(con, "SELECT id FROM verdicts")
        assert [r["action"] for r in db.rows(con, "SELECT action FROM audit_log")] == ["ai"]
    assert run(camp) == 0 and filed(camp) == f  # nothing new to say, so nothing changes


def test_one_step_takes_it_all_back_and_it_is_not_filed_again(camp):
    f = filed(camp)
    r = camp.post("filing/take-back", {})
    assert {who for v in filed(camp).values() for who, _ in v} == {0} and not camp.get("catalog")["bucks"]
    assert run(camp) == 0 and not camp.get("catalog")["bucks"]
    step_back(camp, r)
    assert filed(camp) == f
    camp.post("filing/take-back", {})
    camp.post("filing/on", {})
    run(camp)
    assert len(camp.get("catalog")["bucks"]) == 2


def test_undo_in_the_history_takes_back_that_run_only(camp, tmp_path):
    f = filed(camp)
    visits(camp, tmp_path / "later", [*[[]] * 12, [(1, BUCK)]])
    d = deer(camp)
    assert {(d[i][WHO], d[i][SURE]) for i in ids(camp, 11)} == f[0]  # a new visit joins the profile that is already there
    camp.post(f"history/{camp.get('history')[0]['id']}/undo")
    assert filed(camp) == f and {deer(camp)[i][WHO] for i in ids(camp, 11)} == {0}


def test_naming_confirms_one_photo_and_the_name_stays_with_him(camp):
    f = filed(camp)
    buck, key = next(iter(f[0]))[0], ids(camp, 0)[0]
    camp.post(f"bucks/{buck}/name", {"name": "Tall", "key": key})
    d = deer(camp)
    assert [i for i in d if d[i][SURE] == 1] == [key]
    run(camp)
    assert {n for n, v in filed(camp).items() if any(who == buck for who, _ in v)} >= {0, 1, 2}
    assert not next(b for b in camp.get("catalog")["bucks"] if b["id"] == buck)["new"]


def test_the_rest_of_a_named_visit_follows_unless_a_person_took_it_out(camp):
    camp.post("filing/take-back", {})
    a, b = ids(camp, 7), ids(camp, 8)  # small racks, never compared with anyone
    say(camp, "assign", ids=a[:1], name="Fork", state="confirmed")
    with camp.store.write() as con:  # as in an older catalogue: only one photo of the visit has the name, and it was never split
        con.execute("DELETE FROM held")
        con.execute("UPDATE animals SET track_id=(SELECT track_id FROM animals WHERE id=?) WHERE id=?", (a[0], a[1]))
        con.execute("DELETE FROM tracks WHERE id NOT IN (SELECT track_id FROM animals WHERE track_id IS NOT NULL)")
    run(camp)
    d = deer(camp)
    assert (d[a[0]][SURE], d[a[1]][SURE], d[a[1]][WHO]) == (1, 2, d[a[0]][WHO]) and not d[b[0]][WHO]
    assert camp.get("filing")["finished"] == 1
    say(camp, "rule-out", ids=a[1:], buck_id=d[a[0]][WHO])
    run(camp)
    assert deer(camp)[a[1]][WHO] == 0


def test_a_no_is_final_and_yes_is_never_overruled(camp):
    f = filed(camp)
    one, two = (next(iter(f[n]))[0] for n in (0, 3))
    say(camp, "rule-out", ids=ids(camp, 1), buck_id=one)
    say(camp, "assign", ids=ids(camp, 2), buck_id=two, state="confirmed")  # a person may disagree with every number
    run(camp)
    run(camp)
    now = filed(camp)
    assert now[2] == {(two, 1)}
    assert not now[1] & now[0] or now[1] == {(0, 0)}


def test_merging_and_splitting_become_a_persons_answers(camp):
    f = filed(camp)
    one, two = (next(iter(f[n]))[0] for n in (0, 3))
    camp.post(f"history/{camp.get('history')[0]['id']}/undo")  # held back: nothing left to merge
    camp.post("filing/on", {})
    run(camp)
    names = [b["id"] for b in camp.get("catalog")["bucks"]]
    third = say(camp, "assign", ids=ids(camp, 9), name="Third", state="confirmed")["id"]
    camp.post(f"bucks/{names[0]}/merge", {"into": third})
    with camp.store.connect() as con:
        assert not db.one(con, "SELECT id FROM detections WHERE buck_id=? AND source LIKE 'ai%'", third)
    before = {n for n, v in filed(camp).items() if any(who == third for who, _ in v)}
    run(camp)
    assert before <= {n for n, v in filed(camp).items() if any(who == third for who, _ in v)}
    assert one and two


def test_an_earlier_answer_can_still_be_undone_after_the_app_built_on_it(camp):
    camp.post("filing/take-back", {})
    r = say(camp, "assign", ids=ids(camp, 0), name="Tall", state="confirmed")
    camp.post("filing/on", {})
    run(camp)
    assert sum(who == r["id"] for v in filed(camp).values() for who, _ in v) > 1
    step_back(camp, r)
    assert "Tall" not in [b["name"] for b in camp.get("catalog")["bucks"]]
    run(camp)
    assert filed(camp)[0] == filed(camp)[1]


def test_filing_can_be_switched_off(camp, tmp_path):
    camp.post("filing/off", {})
    camp.post("filing/take-back", {})
    assert run(camp) == 0 and camp.get("filing")["visits"] == 0 and not camp.get("filing")["on"]


def test_the_test_forgets_a_buck_before_looking_for_him(camp):
    f = filed(camp)
    for n, name in ((0, "Tall"), (3, "Wide")):
        b = say(camp, "assign", ids=ids(camp, n), name=name, state="confirmed")["id"]
        say(camp, "assign", ids=ids(camp, n + 1), buck_id=b, state="confirmed")
    run(camp)
    with camp.store.connect() as con:
        before = db.fingerprint(con)
    r = organise.accuracy(camp.store, camp.app.scanner.weights)
    assert (r["bucks"], r["visits"], r["wrong"], r["mixed"]) == (2, 4, 0, 0) and r["right"] == 2 and r["filed"] >= 4
    with camp.store.connect() as con:
        assert db.fingerprint(con) == before
    assert f


def test_what_the_app_filed_never_becomes_a_lesson(camp):
    with camp.store.connect() as con:
        tracks = {}
        for a in db.rows(con, "SELECT id, track_id, capture_id FROM animals WHERE track_id IS NOT NULL"):
            t = tracks.setdefault(a["track_id"], {"ids": [], "caps": set(), "season": 2024})
            t["ids"].append(a["id"])
            t["caps"].add(a["capture_id"])
        _, same, _, answers = likeness.teaching(con, tracks)
    assert not same and answers == 0 and camp.get("filing")["visits"] > 0


def test_a_lesson_learns_what_is_the_same_about_one_deer():
    r = np.random.default_rng(0)
    him = r.normal(0, 1, (20, 32, 16))
    light = r.normal(0, 3, (120, 1, 16)) * (np.arange(16) >= 8)  # half the numbers only say how bright the night was
    X = np.repeat(him, 6, 0) * (np.arange(16) < 8) + light + r.normal(0, .2, (120, 32, 16))
    X = (X / np.linalg.norm(X, axis=2, keepdims=True)).astype(np.float32)
    at = np.tile(np.stack([np.arange(32) // 8, np.arange(32) % 8], 1), (120, 1, 1)).astype(np.float32)
    W = teach.lesson(X, at, [list(range(6 * n, 6 * n + 6)) for n in range(20)], {}, {}, steps=60)

    def gap(W):
        Y = X @ W
        Y = (Y / np.linalg.norm(Y, axis=2, keepdims=True)).reshape(120, -1)
        s, same = Y @ Y.T, np.arange(120)[:, None] // 6 == np.arange(120) // 6
        return s[same].mean() - s[~same].mean()
    assert gap(W) > gap(np.eye(16)) + .05


def test_lines_fit_the_same_rack_from_another_angle_better_than_a_different_rack():
    r = np.random.default_rng(3)

    def draw(rack_, tilt=1.0, size=1.0, move=0):
        out = []
        for x0, y0, x1, y1 in rack_:
            for k in np.linspace(0, 1, 14):
                x, y = x0 + (x1 - x0) * k, y0 + (y1 - y0) * k
                out.append((48 + x * size * tilt + move, 60 - y * size, np.arctan2(-(y1 - y0), (x1 - x0) * tilt) % np.pi / np.pi * 256, 220))
        return np.array(out).clip(0, 255).T.astype(np.uint8).tobytes()
    racks = [[(-4, 0, -26, 18), (-26, 18, -20, 40), (4, 0, 26, 18), (26, 18, 20, 40), (-12, 7, -14, 26), (12, 7, 14, 26)], [(-4, 0, -14, 12), (4, 0, 14, 12), (-14, 12, -30, 14), (14, 12, 34, 30), (14, 12, 8, 30)]]
    a, again, other = rack.Rack(draw(racks[0])), rack.Rack(draw(racks[0], .85, 1.1, 5)), rack.Rack(draw(racks[1]))
    assert rack.overlay(a, a) > .6 and rack.overlay(a, again) > rack.overlay(a, other) + .1
    assert rack.overlay(a, other) == rack.overlay(other, a) and r is not None
    assert json.dumps(rack.overlay(a, again))


def test_nothing_is_filed_between_seasons(camp):
    with camp.store.connect() as con:
        for i in ids(camp, 0):
            con.execute("UPDATE captures SET ts=REPLACE(ts, substr(ts,1,4), '2031') WHERE id=(SELECT capture_id FROM animals WHERE id=?)", (i,))
    run(camp)
    d = deer(camp)
    by = {}
    for i in d:
        if d[i][WHO]:
            by.setdefault(d[i][WHO], set()).add(camp.get("catalog")["photos"][str(d[i][1])][0][:4])
    assert by and all(len(v) == 1 for v in by.values())
    assert TRACK is not None and sort and pieces


def test_another_season_is_only_ever_a_question(camp):
    a = say(camp, "assign", ids=ids(camp, 0), name="Tall", state="confirmed")["id"]
    b = say(camp, "assign", ids=ids(camp, 1), name="Taller", state="confirmed")["id"]
    say(camp, "rule-out", ids=ids(camp, 2), buck_id=a)
    with camp.store.connect() as con:
        for i in ids(camp, 1):
            con.execute("UPDATE captures SET ts=REPLACE(ts, substr(ts,1,4), '2031') WHERE id=(SELECT capture_id FROM animals WHERE id=?)", (i,))
    run(camp)
    assert {"buck": a, "same": b} in [{k: g[k] for k in ("buck", "same")} for g in camp.get("groups")["years"]]
    assert {x["id"] for x in camp.get("catalog")["bucks"]} >= {a, b}  # still two profiles
    d = deer(camp)
    say(camp, "apart", ids=[i for i in d if d[i][WHO] == a], others=[i for i in d if d[i][WHO] == b])
    assert not any({g["buck"], g["same"]} == {a, b} for g in camp.get("groups")["years"])


def test_photos_most_like_a_buck_leave_out_his_own_and_those_ruled_out(camp):
    first = ids(camp, 0)
    say(camp, "assign", ids=first, state="confirmed", name="Hank")
    hank = next(b["id"] for b in camp.get("state")["bucks"] if b["nickname"] == "Hank")
    track = {d[0]: d[7] for d in camp.get("catalog")["deer"]}
    order = camp.get(f"bucks/{hank}/lookalikes")["order"]
    his = {track[i] for i in first}
    assert order and len(order) == len(set(order)) and not his & set(order)
    top = [i for i, t in track.items() if t == order[0]]
    before = camp.get("catalog")["deer"]
    say(camp, "rule-out", ids=top, buck_id=hank)
    assert order[0] not in camp.get(f"bucks/{hank}/lookalikes")["order"]
    assert [d[8] for d in before if d[0] in first] == [hank] * len(first)  # looking files nothing
    say(camp, "rule-out", ids=first[:1], buck_id=hank)  # one photo taken off: the rest stay his
    now = {d[0]: d[8] for d in camp.get("catalog")["deer"]}
    assert not now[first[0]] and all(now[i] == hank for i in first[1:])
