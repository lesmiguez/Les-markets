"""Enhanced recognition: off until agreed to, never over the limit, never paid for twice, and never above what a person said."""
import io
import json
import time
import zipfile
from types import SimpleNamespace

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("onnxruntime")
anthropic = pytest.importorskip("anthropic")
from PIL import Image  # noqa: E402
from test_catalog import WHO, deer, ids, say  # noqa: E402
from test_filing import SURE, camp, filed  # noqa: E402,F401
from test_sorting import make, sort  # noqa: E402,F401

from bucktracker import db, enhanced, organise  # noqa: E402

KEY = "sk-ant-test-0123456789abcdef"


class Stub:
    """Stands in for Anthropic. It knows which painted deer is in each photograph, and answers the way a careful person would."""

    def __init__(self, c, wrong=lambda q, d: d, fail=None, stop="end_turn"):
        self.c, self.wrong, self.fail, self.stop, self.asked, self.sent = c, wrong, fail, stop, [], []
        self.beta, self.messages = SimpleNamespace(messages=self), self

    def who(self, animal):
        with self.c.store.connect() as con:
            a = db.one(con, "SELECT an.x, (SELECT rel_path FROM assets s WHERE s.capture_id=an.capture_id ORDER BY width DESC LIMIT 1) rel FROM animals an WHERE an.id=?", animal)
        im = np.asarray(Image.open(self.c.store.root / a["rel"]).convert("RGB").resize((640, 480)), int)
        x = round(a["x"] * 640)
        return round(im[240:260, x + 40:x + 60, 0].mean() / 40)

    def create(self, **kw):
        if self.fail:
            raise self.fail
        q = self.c.app.scanner.enhanced.asking
        self.asked.append(q["kind"])
        self.sent.append(kw)
        if q["kind"] == "audit":
            seen = {}
            marks = [seen.setdefault(self.who(ids_[0]), len(seen) + 1) for _, ids_ in q["rows"]]
            d = {"rows": marks, "conflict": "", "p_one": 90 if len(seen) == 1 else 10}
        else:
            same = {self.who(i) for i in q["left"]} == {self.who(i) for i in q["right"]}
            d = {"supporting": "same tines", "conflicting": "", "verdict": "same" if same else "different", "p_same": 90 if same else 5}
        d = self.wrong(q, d)
        return SimpleNamespace(model=enhanced.MODEL, stop_reason=self.stop, usage=SimpleNamespace(input_tokens=1000, output_tokens=500), content=[SimpleNamespace(type="text", text=json.dumps(d))])


def settle(c):
    """Wait for the background work to finish."""
    for _ in range(600):
        time.sleep(.05)
        e, s = c.get("enhanced"), c.get("scan")
        if e["state"] == "idle" and s["state"] in ("idle", "paused") and not c.app.scanner.due:
            return e
    raise AssertionError((e, s))


def turn_on(c, stub, **more):
    c.app.scanner.enhanced.client = stub
    c.post("enhanced", {"key": KEY, "on": True, "agree": True, **more})
    return settle(c)


def groups(c):
    f = filed(c)
    return f, [{n for n in f if f[n] == v} for v in {frozenset(v) for v in f.values()} if v != {(0, 0)}]


def test_it_is_off_until_agreed_to_and_given_a_key(camp):
    stub = Stub(camp)
    camp.app.scanner.enhanced.client = stub
    e = camp.get("enhanced")
    assert not e["on"] and not e["key"] and e["limit"] == 10 and e["spent"] == 0 and e["waiting"] > 0 and e["estimate"] > 0
    assert "Anthropic" in camp.post("enhanced", {"on": True}, 400)["error"]
    assert "key" in camp.post("enhanced", {"on": True, "agree": True}, 400)["error"]
    assert "sk-" in camp.post("enhanced", {"key": "hello"}, 400)["error"]
    assert not camp.get("enhanced")["on"] and not stub.asked
    with camp.store.connect() as con:
        assert not db.one(con, "SELECT id FROM comparisons")


def test_answers_are_kept_and_nothing_is_asked_twice(camp):
    before = filed(camp)
    stub = Stub(camp)
    e = turn_on(camp, stub)
    assert e["on"] and e["key"] and e["waiting"] == 0 and e["answers"] == len(stub.asked) > 0 and not e["message"]
    assert {"pair", "audit", "profile"} <= set(stub.asked)
    assert e["spent"] == e["total"] == round(len(stub.asked) * (1000 * 8 + 500 * 40) / 1e6, 2)
    f = filed(camp)
    assert f[0] == f[1] == f[2] and f[3] == f[4] and f[0] != f[3] and {*f[5], *f[6]} == f[0] | f[3]
    assert {how for v in f.values() for who, how in v if who} == {2}  # filed by the app: never called confirmed
    assert f[7] == f[8] == f[9] == f[10] == {(0, 0)}
    assert before == f  # on these plain painted deer both ways agree
    n = len(stub.asked)
    camp.post("enhanced", {"on": False})
    settle(camp)
    turn_on(camp, stub)
    camp.app.scanner.enhanced.run(camp.app.scanner.weights)
    assert len(stub.asked) == n and filed(camp) == f
    kw = stub.sent[0]  # what actually goes out: one picture and the question, and nothing that says where or when
    assert kw["model"] == "claude-fable-5-2" and "thinking" not in kw and kw["fallbacks"] == "default" and kw["output_config"]["format"]["type"] == "json_schema"
    picture, text = kw["messages"][0]["content"]
    assert picture["type"] == "image" and text["type"] == "text" and text["text"] in enhanced.TEXT.values() and len(kw["messages"]) == 1 and len(kw["messages"][0]["content"]) == 2
    assert KEY not in json.dumps(camp.get("enhanced")) and KEY not in json.dumps(camp.get("state"))


def test_the_key_stays_out_of_the_database_and_out_of_backups(camp):
    turn_on(camp, Stub(camp))
    assert (camp.store.root / enhanced.KEY_FILE).read_text() == KEY
    b = camp.post("backups")
    with zipfile.ZipFile(b["path"]) as z:
        assert not any(KEY.encode() in z.read(n) for n in z.namelist()) and enhanced.KEY_FILE not in z.namelist()
    camp.post("enhanced", {"key": "", "on": False})
    assert not (camp.store.root / enhanced.KEY_FILE).exists() and not camp.get("enhanced")["key"]


def test_answers_travel_with_a_backup_and_come_back_on_restore(camp):
    stub = Stub(camp)
    turn_on(camp, stub)
    f, n = filed(camp), len(stub.asked)
    b = camp.post("backups")
    camp.post("enhanced", {"on": False})
    settle(camp)
    with camp.store.write() as con:
        con.execute("DELETE FROM comparisons")
    camp.post("filing/take-back", {})
    assert {who for v in filed(camp).values() for who, _ in v} == {0} and camp.get("enhanced")["answers"] == 0
    camp.post(f"backups/{b['name']}/restore")
    e = settle(camp)
    assert e["on"] and e["answers"] == n and e["waiting"] == 0 and filed(camp) == f and len(stub.asked) == n
    assert (camp.store.root / enhanced.KEY_FILE).read_text() == KEY  # the key was never in the backup, and restoring leaves it where it is


def test_at_the_limit_it_stops_asking_and_the_apps_own_matching_carries_on(camp):
    before = filed(camp)
    stub = Stub(camp)
    e = turn_on(camp, stub, limit=0)
    assert not stub.asked and "limit" in e["message"] and e["spent"] == 0 and e["waiting"] > 0
    assert filed(camp) == before
    camp.post("enhanced", {"limit": 0.1})  # room for two or three
    e = settle(camp)
    assert 0 < len(stub.asked) <= 4 and e["spent"] <= 0.1 + 0.06 and "limit" in e["message"] and filed(camp) == before


@pytest.mark.parametrize("fail", ["connection", "key"])
def test_without_a_connection_or_a_good_key_nothing_is_lost(camp, fail):
    before = filed(camp)
    r = SimpleNamespace(request=None, status_code=401, headers={})
    stub = Stub(camp, fail=anthropic.APIConnectionError(request=None) if fail == "connection" else anthropic.AuthenticationError("bad key", response=r, body=None))
    e = turn_on(camp, stub)
    assert ("connection" in e["message"] or "key" in e["message"]) and e["answers"] == 0 and filed(camp) == before
    assert camp.get("scan")["state"] == "idle" and not camp.get("scan")["message"]


def test_an_answer_that_was_declined_is_cannot_tell_and_files_nothing_new(camp):
    stub = Stub(camp, stop="refusal")
    e = turn_on(camp, stub)
    f = filed(camp)
    assert e["waiting"] == 0 and set(stub.asked) == {"pair"} and {who for v in f.values() for who, _ in v} == {0}
    with camp.store.connect() as con:
        assert {r["verdict"] for r in db.rows(con, "SELECT verdict FROM comparisons")} == {"cannot_tell"}


def test_a_look_alike_that_joins_one_visit_at_a_time_is_caught_by_the_audit(camp):
    """Visit against visit, buck 2 is called the same as buck 1 every time. The audit of the whole profile sees two bucks."""
    stub = Stub(camp, wrong=lambda q, d: {**d, "verdict": "same", "p_same": 90} if q["kind"] == "pair" else d)
    turn_on(camp, stub)
    f = filed(camp)
    one, two = f[0], f[3]
    assert one == f[1] == f[2] and (two == f[4] or two == {(0, 0)}) and not (one & two - {(0, 0)})


def test_what_a_person_said_always_wins(camp):
    one = ids(camp, 0)
    say(camp, "assign", ids=one, state="confirmed", name="Hank")
    hank = deer(camp)[one[0]][WHO]
    say(camp, "rule-out", ids=ids(camp, 1), buck_id=hank)
    stub = Stub(camp)
    turn_on(camp, stub)
    f = filed(camp)
    assert f[0] == {(hank, 1)} and f[2] == {(hank, 2)}  # his own answer stays confirmed; what the app adds is only AI-identified
    assert hank not in {who for who, _ in f[1]}  # ruled out, whatever the comparison says
    r = camp.post("filing/take-back", {})
    assert filed(camp)[0] == {(hank, 1)} and filed(camp)[2] == {(0, 0)} and r["undo"]


def test_the_sheet_is_only_antler_close_ups(camp):
    with camp.store.connect() as con:
        nodes, _, book = enhanced.plan(con, camp.app.scanner.weights, camp.store.root)
        q = next(iter(book.missing.values()))
        im = Image.open(io.BytesIO(enhanced.sheet(con, camp.store.root, q["rows"])))
    assert im.size == (6 * 210, 2 * 238) and not im.getexif()


def test_an_account_that_turns_down_the_fuller_request_is_asked_more_plainly(camp):
    """Turned down outright costs nothing. The plainer request is remembered for the rest of the run."""
    r = SimpleNamespace(request=None, status_code=400, headers={})

    class Fussy(Stub):
        def create(self, **kw):
            if "output_config" in kw:
                self.sent.append(kw)
                raise anthropic.BadRequestError("not available", response=r, body=None)
            return super().create(**kw)
    stub = Fussy(camp)
    e = turn_on(camp, stub)
    refused = [kw for kw in stub.sent if "output_config" in kw]
    assert len(refused) == 2 and e["waiting"] == 0 and e["answers"] == len(stub.asked) > 0 and not e["message"]
    assert "JSON" in stub.sent[-1]["messages"][0]["content"][1]["text"]
    f = filed(camp)
    assert f[0] == f[1] == f[2] and f[3] == f[4] and f[0] != f[3] and f[0] != {(0, 0)}
    assert enhanced.read('Here you go: {"verdict": "same", "p_same": 80, "supporting": "x", "conflicting": ""} ', "pair")["p_same"] == 80
    assert enhanced.read("no idea", "pair") is None and enhanced.read('{"verdict": "maybe", "p_same": 1}', "pair") is None
