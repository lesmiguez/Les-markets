"""Correcting who is who: moving, merging, splitting, ruling out, setting aside, and undoing each of them."""
import sqlite3

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("onnxruntime")
from test_sorting import BUCK, DOE, MAYBE, make, visits  # noqa: E402,F401
from test_tracker import Client, full, seeded  # noqa: E402,F401

from bucktracker import catalog, core, db  # noqa: E402
from bucktracker.catalog import read  # noqa: E402

KEY, PHOTO, VIEW, HAND, TRACK, WHO, SURE, ASKED = 0, 1, 5, 6, 7, 8, 9, 10


def cat(c):
    return c.get("catalog")


def deer(c):
    return {d[KEY]: d for d in cat(c)["deer"]}


def track(c, key):
    k = cat(c)
    return k["tracks"][str(next(d[TRACK] for d in k["deer"] if d[KEY] == key))]


def whole(c):
    """Everything that says who is who, to compare before a change and after undoing it."""
    with c.store.connect() as con:
        out = {t: db.rows(con, f"SELECT * FROM {t} ORDER BY id") for t in ("bucks", "detections", "encounter_bucks", "tracks", "verdicts", "buck_seasons", "match_proposals", "encounters")}
        out["animals"] = db.rows(con, "SELECT id, track_id, view FROM animals ORDER BY id")
        return out


@pytest.fixture
def herd(make, tmp_path):  # noqa: F811
    """Three visits by buck 1, one by buck 2 with buck 1 beside him, one unlikely deer, one doe. Two photos each."""
    c = make()
    visits(c, tmp_path / "in", [[(1, BUCK)], [(1, BUCK)], [(1, BUCK)], [(2, BUCK), (1, BUCK)], [(3, MAYBE)], [(4, DOE)]])
    return c


def ids(c, n):
    """The deer photos of the n-th visit's followed deer, oldest first."""
    k, by = cat(c), {}
    for d in k["deer"]:
        if d[TRACK]:
            by.setdefault(d[TRACK], []).append(d[KEY])
    return sorted(by.values(), key=lambda v: (k["photos"][str(next(d[PHOTO] for d in k["deer"] if d[KEY] == v[0]))][0], v[0]))[n]


def say(c, action, ok=200, **body):
    return c.post("deer/" + action, body, ok)


def step_back(c, r):
    c.post(f"history/{r['undo']}/undo")


def test_only_the_photos_a_person_ticked_are_confirmed(herd, monkeypatch):
    ticks = iter(f"2030-01-01T00:{n // 60:02d}:{n % 60:02d}" for n in range(3600))
    for m in (db, core, catalog):  # time moves on between any two answers, however fast the computer is
        monkeypatch.setattr(m, "now", lambda: next(ticks))
    one, two = ids(herd, 0)
    before = whole(herd)
    r = say(herd, "assign", ids=[one], maybe=[two], name="Tall", state="confirmed")
    d = deer(herd)
    assert (d[one][WHO], d[one][SURE], d[two][WHO], d[two][SURE]) == (r["id"], 1, r["id"], 0)
    assert all(not x[WHO] for k, x in d.items() if k not in (one, two))
    say(herd, "assign", ids=[one, two], buck_id=r["id"], state="probable")
    assert deer(herd)[one][SURE] == 1  # a later "probably" never weakens it
    assert "already have a buck called" in say(herd, "assign", 400, ids=ids(herd, 1), name="tall")["error"]
    step_back(herd, r) if whole(herd) != before else None
    assert whole(herd) == before


def test_every_change_can_be_undone_exactly(herd):
    a = say(herd, "assign", ids=ids(herd, 0) + ids(herd, 1), name="A", state="confirmed")["id"]
    b = say(herd, "assign", ids=ids(herd, 2), name="B", state="probable")["id"]
    herd.send("PATCH", f"bucks/{a}", {"hero_capture_id": deer(herd)[ids(herd, 0)[0]][PHOTO]})
    first, second = ids(herd, 0)
    for action, body in [("assign", dict(ids=[first], buck_id=b, state="confirmed")), ("assign", dict(ids=[first, *ids(herd, 1)], name="C", state="probable")),
                         ("rule-out", dict(ids=[second], buck_id=a)), ("rule-out", dict(ids=ids(herd, 3), buck_id=a)), ("aside", dict(ids=[first], how="unsure")),
                         ("aside", dict(ids=ids(herd, 0), how="not_buck")), ("aside", dict(ids=ids(herd, 3), how="skip")), ("view", dict(id=first, view="b"))]:
        before = whole(herd)
        r = say(herd, action, **body)
        assert whole(herd) != before, action
        step_back(herd, r)
        assert whole(herd) == before, action


def test_moving_one_photo_leaves_the_rest_and_remembers_the_mistake(herd):
    first, second = ids(herd, 0)
    a = say(herd, "assign", ids=[first, second], name="A", state="confirmed")["id"]
    herd.send("PATCH", f"bucks/{a}", {"hero_capture_id": deer(herd)[first][PHOTO]})
    b = say(herd, "assign", ids=[first], name="B", state="confirmed")["id"]
    d = deer(herd)
    assert (d[first][WHO], d[second][WHO], d[second][SURE]) == (b, a, 1)
    assert track(herd, first)[3] == [a] and track(herd, second)[3] == []  # "not A" is kept for the moved photo only
    assert next(x for x in cat(herd)["bucks"] if x["id"] == a)["hero"] is None
    assert herd.get("learning")["no"] == 1


def test_a_visit_with_nothing_left_no_longer_counts_as_a_sighting(herd):
    a = say(herd, "assign", ids=ids(herd, 0) + ids(herd, 1), name="A", state="confirmed")["id"]
    assert herd.get(f"bucks/{a}")["confirmed"] == 2
    say(herd, "assign", ids=ids(herd, 0), name="B")
    assert herd.get(f"bucks/{a}")["confirmed"] == 1


def test_no_is_kept_and_he_is_not_offered_again(herd):
    a = say(herd, "assign", ids=ids(herd, 0), name="A", state="confirmed")["id"]
    b = say(herd, "assign", ids=ids(herd, 1), name="B", state="confirmed")["id"]
    him = ids(herd, 2)
    assert set(say(herd, "closest", ids=him)["order"]) == {a, b}
    r = say(herd, "rule-out", ids=him, buck_id=a)
    c = say(herd, "closest", ids=him)
    assert c["order"] == [b] and c["ruled_out"] == [a]
    assert not deer(herd)[him[0]][WHO] and herd.get("learning")["no"] == 1
    step_back(herd, r)
    assert set(say(herd, "closest", ids=him)["order"]) == {a, b}


def test_skipped_and_unsure_deer_stay_on_a_list(herd, make):  # noqa: F811
    him, other = ids(herd, 0), ids(herd, 1)
    say(herd, "aside", ids=him, how="skip")
    say(herd, "aside", ids=other, how="unsure")
    again = make()  # the app was closed and opened
    assert track(again, him[0])[:3] == ["open", "buck", 1] and track(again, other[0])[0] == "unsure"
    say(again, "aside", ids=him + other, how="open")
    assert track(again, him[0])[:3] == ["open", "buck", 0] and track(again, other[0])[0] == "open"
    say(again, "aside", ids=him, how="skip")
    say(again, "assign", ids=him, name="A")
    assert track(again, him[0])[:3] == ["buck", "buck", 0]


def test_one_buck_cannot_be_two_deer_in_a_photo(herd):
    both = ids(herd, 3) + ids(herd, 4)
    assert len({deer(herd)[k][PHOTO] for k in both}) == 2
    assert "same photo" in say(herd, "assign", 400, ids=both, name="A")["error"]
    a = say(herd, "assign", ids=ids(herd, 3), name="A")["id"]
    say(herd, "assign", ids=ids(herd, 4), buck_id=a, state="confirmed")  # a person says he is the other one: the unconfirmed tag gives way
    d = deer(herd)
    assert [d[k][WHO] for k in both] == [0, 0, a, a]
    assert "already confirmed" in say(herd, "assign", 400, ids=ids(herd, 3), buck_id=a)["error"]
    assert a in say(herd, "closest", ids=ids(herd, 3))["beside"]


def test_unlikely_deer_are_settled_together(herd):
    k = cat(herd)
    maybe = [d[KEY] for d in k["deer"] if d[TRACK] and k["tracks"][str(d[TRACK])][1] == "possible"]
    assert len(maybe) == 2
    r = say(herd, "promote", ids=[], rest=maybe)
    assert track(herd, maybe[0])[0] == "not_buck"
    step_back(herd, r)
    say(herd, "promote", ids=maybe[:1])
    assert track(herd, maybe[0])[:2] == ["open", "buck"]
    doe = [d[KEY] for d in k["deer"] if not d[TRACK]]
    say(herd, "assign", ids=doe, name="Surprise")  # a deer the app passed over can still be named
    assert track(herd, doe[0])[0] == "buck"


def test_merge_then_undo_gives_back_both(herd):
    a = say(herd, "assign", ids=ids(herd, 0), name="A", state="confirmed")["id"]
    b = say(herd, "assign", ids=ids(herd, 1), name="B")["id"]
    herd.send("PUT", f"bucks/{b}/seasons/2024", {"age_low": 4.5, "points_total": 9})
    before = whole(herd)
    r = herd.post(f"bucks/{b}/merge", {"into": a})
    d = deer(herd)
    assert [(d[k][WHO], d[k][SURE]) for k in ids(herd, 0) + ids(herd, 1)] == [(a, 1), (a, 1), (a, 0), (a, 0)]  # joining confirms nothing
    assert [x["id"] for x in cat(herd)["bucks"]] == [a] and cat(herd)["records"][0]["points_total"] == 9 or len(cat(herd)["records"]) == 2
    step_back(herd, r)
    assert whole(herd) == before


def test_angles_can_be_corrected(herd):
    k = ids(herd, 0)[0]
    say(herd, "view", id=k, view="s")
    assert deer(herd)[k][VIEW:HAND + 1] == ["s", 1]
    say(herd, "view", 400, id=k, view="?")


def test_works_without_the_photo_models(full):  # noqa: F811
    """Tags made by hand, with no deer found by the computer, can be moved, ruled out and confirmed the same way."""
    k = cat(full)
    a, b = (next(x["id"] for x in k["bucks"] if x["id"] == full.buck(c)["id"]) for c in ("LO-A", "LO-B"))
    his = [d[KEY] for d in k["deer"] if d[WHO] == a]
    assert his and all(str(x).startswith("d") for x in his)
    before = whole(full)
    r = say(full, "assign", ids=his[:1], buck_id=a, state="confirmed")
    assert deer(full)[his[0]][SURE] == 1
    step_back(full, r)
    r = say(full, "rule-out", ids=his[:1], buck_id=a)
    assert his[0] not in [d[KEY] for d in cat(full)["deer"] if d[WHO] == a]
    step_back(full, r)
    assert whole(full) == before
    tagged = {d[PHOTO] for d in k["deer"]}
    bare = next(int(p) for p, v in k["photos"].items() if int(p) not in tagged and v[0])
    say(full, "assign", ids=[f"p{bare}"], buck_id=b)
    assert bare in [d[PHOTO] for d in cat(full)["deer"] if d[WHO] == b]
    say(full, "aside", ids=[next(d[KEY] for d in cat(full)["deer"] if d[PHOTO] == bare)], how="not_buck")
    assert bare not in [d[PHOTO] for d in cat(full)["deer"] if d[WHO]]


def test_nothing_disappears_from_the_catalogue(seeded):  # noqa: F811
    """Before the photos are imported, every profile and what is recorded about it still shows."""
    k = cat(seeded)
    assert len(k["bucks"]) == len(seeded.get("bucks"))
    assert all(b["away"] for b in k["bucks"] if seeded.get(f"bucks/{b['id']}")["probable"])


def test_upgrade_saves_a_copy_and_keeps_every_value(herd, tmp_path, make):  # noqa: F811
    a = say(herd, "assign", ids=ids(herd, 0), name="Tall", state="confirmed")["id"]
    herd.send("PUT", f"bucks/{a}/seasons/2024", {"age_low": 4.5})
    path = herd.store.root / "bucktracker.sqlite3"
    con = sqlite3.connect(path)
    earlier = len(db.MIGRATIONS) - 5
    con.executescript(f"DROP TABLE weather; ALTER TABLE cameras DROP COLUMN latitude; ALTER TABLE cameras DROP COLUMN longitude; DROP TABLE comparisons; ALTER TABLE tracks DROP COLUMN skipped_at; ALTER TABLE detections DROP COLUMN skipped_at; ALTER TABLE animals DROP COLUMN view; ALTER TABLE animals DROP COLUMN detail; DROP TABLE apart; ALTER TABLE animals DROP COLUMN wide; ALTER TABLE animals DROP COLUMN lines; DROP TABLE held; PRAGMA user_version={earlier};")
    old = db.fingerprint(con)
    con.close()
    c = make()
    saved = c.store.root / "backups" / c.store.upgraded
    with sqlite3.connect(saved) as copy:
        assert db.fingerprint(copy) == old and copy.execute("PRAGMA user_version").fetchone()[0] == earlier
    with c.store.connect() as con:
        assert db.fingerprint(con, {t: cols for t, (cols, _) in old.items()}) == old
        assert [b["name"] for b in read(con)["bucks"]] == ["Tall"]
    assert make().store.upgraded is None


def test_an_upgrade_that_changes_anything_is_put_back(herd, monkeypatch, make):  # noqa: F811
    say(herd, "assign", ids=ids(herd, 0), name="Tall", state="confirmed")
    path = herd.store.root / "bucktracker.sqlite3"
    with sqlite3.connect(path) as con:
        old = db.fingerprint(con)
    monkeypatch.setattr(db, "MIGRATIONS", [*db.MIGRATIONS, "UPDATE detections SET state='probable' WHERE state='confirmed';\n"])
    with pytest.raises(db.UserError, match="put back"):
        make()
    with sqlite3.connect(path) as con:
        assert db.fingerprint(con) == old and con.execute("PRAGMA user_version").fetchone()[0] == len(db.MIGRATIONS) - 1
