"""Visits proposed as one buck: what is put together, what never is, and what a person's answers change."""
import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("onnxruntime")
from test_catalog import TRACK, WHO, deer, ids, say, step_back, whole  # noqa: E402
from test_sorting import BUCK, Fake, make, pieces, sort, visits  # noqa: E402,F401

from bucktracker import db, likeness  # noqa: E402


@pytest.fixture
def camp(make, tmp_path, monkeypatch):  # noqa: F811
    """Buck 1 in visits 0, 1 and 2, buck 2 in 3 and 4, both together in 5, and four others seen once each."""
    monkeypatch.setattr(likeness, "PEOPLE", 3)
    monkeypatch.setitem(db.DEFAULTS, "auto_file", "0")  # what is filed without asking has its own tests
    c = make()
    visits(c, tmp_path / "in", [[(1, BUCK)], [(1, BUCK)], [(1, BUCK)], [(2, BUCK)], [(2, BUCK)], [(1, BUCK), (2, BUCK)], *([(n, BUCK)] for n in (3, 4, 5, 6))])
    return c


def groups(c):
    g = c.get("groups")
    assert g["ready"], g
    d = deer(c)
    who = {d[i][TRACK]: n for n in range(11) for i in ids(c, n)}
    return sorted((x["buck"], sorted(who[t] for t in x["tracks"])) for x in g["groups"])


def test_visits_by_one_buck_are_put_together_and_two_in_one_photo_never_are(camp):
    before = whole(camp)
    found = groups(camp)
    one, two = (next(set(g) for b, g in found if not b and n in g) for n in (0, 3))
    assert {frozenset(one), frozenset(two)} == {frozenset({0, 1, 2, x}) if x in one else frozenset({3, 4, x}) for x in (5, 6)}
    assert whole(camp) == before  # looking changes nothing


def test_a_visit_taken_out_stays_out_and_undo_brings_it_back(camp):
    first = groups(camp)
    r = say(camp, "apart", ids=ids(camp, 0), others=ids(camp, 1) + ids(camp, 2))
    assert not any(0 in g and (1 in g or 2 in g) for _, g in groups(camp))
    step_back(camp, r)
    assert groups(camp) == first
    say(camp, "apart", ids=ids(camp, 0), others=ids(camp, 1) + ids(camp, 2))
    name = say(camp, "assign", maybe=ids(camp, 1), name="Tall")["id"]
    left = groups(camp)
    assert any(b == name and 2 in g for b, g in left)
    assert not any(b == name and 0 in g for b, g in left)  # not offered as the buck he was kept apart from either


def test_naming_a_group_leaves_unticked_photos_probable_and_offers_the_rest(camp):
    a, b, more = ids(camp, 0), ids(camp, 1), ids(camp, 2)
    before = whole(camp)
    r = say(camp, "assign", ids=a[:1], maybe=a[1:] + b, name="Tall", state="confirmed")
    d = deer(camp)
    assert [d[i][WHO + 1] for i in a + b] == [1, 0, 0, 0]
    assert any(k == r["id"] and 2 in g for k, g in groups(camp))
    no = say(camp, "rule-out", ids=more, buck_id=r["id"])
    assert not any(k == r["id"] and 2 in g for k, g in groups(camp))
    step_back(camp, no)
    step_back(camp, r)
    assert whole(camp) == before


def test_other_seasons_are_never_put_together(camp):
    with camp.store.connect() as con:
        for i in ids(camp, 0):
            con.execute("UPDATE captures SET ts=REPLACE(ts, substr(ts,1,4), '2031') WHERE id=(SELECT capture_id FROM animals WHERE id=?)", (i,))
    assert not any(10 in g for _, g in groups(camp))  # now the latest visit of all


def test_photos_sorted_by_an_earlier_version_are_looked_at_again_without_touching_decisions(camp, make):  # noqa: F811
    say(camp, "assign", ids=ids(camp, 0), name="Tall", state="confirmed")
    before = whole(camp)
    with camp.store.connect() as con:
        con.execute("UPDATE animals SET wide=NULL, lines=NULL")
    seen = len(Fake.seen)
    c = make()
    sort(c)
    with c.store.connect() as con:
        assert not db.one(con, "SELECT an.id FROM animals an JOIN tracks t ON t.id=an.track_id WHERE t.tier='buck' AND an.wide IS NULL")
    assert len(Fake.seen) == seen and whole(c) == before


def test_small_racks_are_neither_grouped_nor_asked_about(camp, tmp_path):
    visits(camp, tmp_path / "later", [*[[]] * 12, [(0, BUCK)], [(0, BUCK)]])
    g = camp.get("groups")
    assert len(g["small"]) == 2 and not any(t in g["small"] for x in g["groups"] for t in x["tracks"])


def test_one_buck_looks_closer_to_himself_than_to_anyone_else():
    x = np.stack([likeness.unpack(pieces(w, n)) for w, n in ((1, 1), (1, 2), (2, 3), (3, 4))])
    s = likeness.compare(x[0], x)
    assert s[1] > s[2] + .3 and s[1] > s[3] + .3
    assert np.allclose(likeness.compare(x[1], x)[0], s[1], atol=1e-5)
