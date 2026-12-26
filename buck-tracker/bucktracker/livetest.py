"""A live test of enhanced recognition on a COPY of your data. Your real data folder is only read, never written.

    python -m bucktracker.livetest            (or double-click "Live Test (uses a copy)")

It copies your data to BuckTrackerLiveTest, asks Anthropic real questions with your API key, and checks: the connection, that the
spending limit stops it, that answers are saved and never asked twice, that matches are filed as AI-identified, that your own
answers are untouched and your corrections stick, and that it carries on without a connection. It can never spend more than the
limit: it stops asking a little under it. The report has no names, places or photos in it.
"""
import getpass
import hashlib
import os
import shutil
import sqlite3
import sys
import time
from collections import Counter
from pathlib import Path

LIMIT, MARGIN, FIRST = 10.0, 0.40, 0.30  # the most to spend, how far under it to stop (one answer can't cost more), and the small first limit that proves the stop


def copy(src, dst):
    if dst.exists():
        shutil.rmtree(dst)
    dst.mkdir(parents=True)
    old = sqlite3.connect(f"file:{(src / 'bucktracker.sqlite3').as_posix()}?mode=ro", uri=True)
    new = sqlite3.connect(dst / "bucktracker.sqlite3")
    try:
        old.backup(new)
    finally:
        new.close()
        old.close()
    if (src / "likeness.npz").exists():
        shutil.copy2(src / "likeness.npz", dst / "likeness.npz")
    if (src / "originals").exists():
        shutil.copytree(src / "originals", dst / "originals")


def main():
    from . import __version__, db, enhanced, organise
    from .app import create_app, default_data_dir
    limit = LIMIT
    for a in sys.argv[1:]:
        if a.startswith("--limit="):
            limit = min(LIMIT, float(a.split("=")[1]))
    src = Path(default_data_dir()).resolve()
    dst = src.parent / "BuckTrackerLiveTest"
    if not (src / "bucktracker.sqlite3").exists():
        print(f"No Buck Tracker data was found in {src}.")
        return 1
    if not enhanced.installed():
        print("The add-on for enhanced recognition isn't installed. Start Buck Tracker once with the internet connected, then run this again.")
        return 1
    key = os.environ.get("ANTHROPIC_API_KEY") or ((src / enhanced.KEY_FILE).read_text().strip() if (src / enhanced.KEY_FILE).exists() else "")
    if not key:
        print("Paste your Anthropic API key and press Enter. It isn't shown as you paste, and it is used for this test only.")
        key = getpass.getpass("API key: ").strip()
    print(f"\nBuck Tracker {__version__} live test. Most it can spend: ${limit:.2f}.\nCopying your data to {dst} ...")
    began = time.time()
    copy(src, dst)
    os.environ.pop("ANTHROPIC_API_KEY", None)
    lines, failed = [], []

    def say(ok, what, detail=""):
        mark = "PASS" if ok is True else "FAIL" if ok is False else "    "
        if ok is False:
            failed.append(what)
        lines.append(f"{mark}  {what}{': ' + str(detail) if detail != '' else ''}")
        print(lines[-1], flush=True)

    def mine(root):
        """Everything a person decided, as one checksum."""
        con = sqlite3.connect(f"file:{(root / 'bucktracker.sqlite3').as_posix()}?mode=ro", uri=True)
        try:
            h = hashlib.sha256()
            for q in ("SELECT id, capture_id, buck_id, state, source FROM detections WHERE source='human' ORDER BY id", "SELECT id, code, nickname, status FROM bucks WHERE origin<>'ai' ORDER BY id",
                      "SELECT * FROM verdicts ORDER BY id", "SELECT * FROM buck_seasons ORDER BY id", "SELECT id, sha256 FROM assets ORDER BY id"):
                h.update(repr(con.execute(q).fetchall()).encode())
            return h.hexdigest()[:12], con.execute("SELECT COUNT(*) FROM detections WHERE source='human'").fetchone()[0]
        finally:
            con.close()

    real_before = mine(src)
    app = create_app(dst, auto_scan=False)
    c, H, sc = app.test_client(), {"X-Buck-Tracker": "1"}, app.scanner
    post = lambda path, body=None: c.post("/api/" + path, json=body or {}, headers=H)
    status = lambda: c.get("/api/enhanced").json
    count = lambda sql: sqlite3.connect(dst / "bucktracker.sqlite3").execute(sql).fetchone()[0]
    ai = lambda: count("SELECT COUNT(DISTINCT capture_id) FROM detections WHERE source LIKE 'ai%' AND buck_id IS NOT NULL")
    before = mine(dst)
    say(before == real_before, "The copy holds the same answers of yours as the real data", f"{before[1]} confirmed photos")
    if sc.problem:
        say(False, "Recognition models", sc.problem)
        return finish(dst, lines, failed, began)
    w = sc.weights
    w.like.refresh(app.store)
    organise.run(app.store, w)
    alone = ai()
    say(None, "Filed by the app's own matching", f"{alone} photos")
    e = status()
    say(None, "Waiting to be asked", f"{e['waiting']} comparisons, first estimate ${e['estimate']:.2f}")
    if not e["waiting"]:
        say(None, "Nothing needs asking, so there is nothing to test live. Add photos of bucks first.")
        return finish(dst, lines, failed, began)
    if e["estimate"] > limit - MARGIN:
        say(None, "NOTE", f"the estimate is above the limit. It will stop a little under ${limit:.2f} and leave the rest unasked.")

    # 1. the switch needs agreement, and the connection works
    say(post("enhanced", {"key": key, "on": True}).status_code == 400, "It refuses to switch on without your agreement")
    r = post("enhanced", {"key": key, "on": True, "agree": True, "limit": min(FIRST, limit - MARGIN)})
    say(r.status_code == 200, "Switched on with a key, agreement and a limit", "" if r.status_code == 200 else r.json)
    sc.enhanced.run(w)
    e = status()
    say(e["answers"] > 0, "Connection to Anthropic: real answers came back", f"{e['answers']} answers, ${e['spent']:.2f}" if e["answers"] else e["message"])
    if not e["answers"]:
        return finish(dst, lines, failed, began)
    form = sc.enhanced.form
    # 2. the limit stops it
    say("limit" in e["message"] and e["spent"] <= FIRST + MARGIN and e["waiting"] > 0, "The spending limit stopped it", f"limit ${min(FIRST, limit - MARGIN):.2f}, spent ${e['spent']:.2f}, {e['waiting']} left unasked")
    # 3. the rest, up to the real limit
    post("enhanced", {"limit": limit - MARGIN})
    t = time.time()
    sc.enhanced.run(w)
    organise.run(app.store, w)
    e = status()
    kinds = dict(Counter(k for k, in sqlite3.connect(dst / "bucktracker.sqlite3").execute("SELECT kind FROM comparisons")))
    models = dict(Counter(k for k, in sqlite3.connect(dst / "bucktracker.sqlite3").execute("SELECT model FROM comparisons")))
    verdicts = dict(Counter(k for k, in sqlite3.connect(dst / "bucktracker.sqlite3").execute("SELECT verdict FROM comparisons WHERE kind<>'audit'")))
    say(None, "Asked", f"{e['answers']} comparisons {kinds} in {time.time() - t:.0f}s, answers {verdicts}, by {models}")
    say(e["spent"] <= limit, "Spent no more than the limit", f"${e['spent']:.2f} of ${limit:.2f}; about ${e['each']:.3f} each")
    say(None, "Seasons fully answered", ", ".join(f"{s['season']}: {'yes' if s['done'] else str(s['waiting']) + ' waiting'}" for s in e["seasons"]) + (f". Stopped: {e['message']}" if e["message"] else ""))
    # 4. nothing is asked twice
    n = e["answers"]
    post("enhanced", {"limit": limit - MARGIN})
    if not e["waiting"]:
        sc.enhanced.run(w)
    doubles = count("SELECT COUNT(*) - COUNT(DISTINCT key) FROM comparisons")
    say(status()["answers"] == n and not doubles, "Answers are saved and nothing was asked twice", f"{n} saved, asked again: {status()['answers'] - n}")
    # 5. filing
    filed = ai()
    wrong = count("SELECT COUNT(*) FROM detections WHERE source LIKE 'ai%' AND state='confirmed'")
    say(wrong == 0, "What it filed is AI-identified, never confirmed", f"{filed} photos filed (the app alone: {alone}); {c.get('/api/filing').json['bucks']} profiles")
    say(mine(dst) == before, "Your own answers, profiles and photo records are unchanged")
    # 6. corrections stick
    k = c.get("/api/catalog").json
    by = {}
    for d in k["deer"]:
        if d[7] and d[8] and d[9] == 2:  # followed, filed, and filed by the app
            by.setdefault((d[8], d[7]), []).append(d[0])
    bucks = Counter(b for b, _ in by)
    pick = next(((b, t) for (b, t) in sorted(by) if bucks[b] >= 3), None)
    if pick:
        b, t = pick
        other = next(tt for (bb, tt) in sorted(by) if bb == b and tt != t)
        post("deer/rule-out", {"ids": by[b, t], "buck_id": b})
        post("deer/assign", {"ids": by[b, other], "buck_id": b, "state": "confirmed"})
        spent = status()["spent"]
        sc.enhanced.run(w)
        organise.run(app.store, w)
        d = {x[0]: x for x in c.get("/api/catalog").json["deer"]}
        say(all(d[i][8] != b for i in by[b, t] if i in d), "A visit you said is not him stays out of his profile after it looks again")
        say(all(d[i][8] == b and d[i][9] == 1 for i in by[b, other]), "A visit you confirmed stays confirmed after it looks again")
        say(None, "Looking again after two corrections cost", f"${status()['spent'] - spent:.2f}")
    else:
        say(None, "No profile with three visits filed by the app, so corrections were not tested")
    # 7. without a connection
    held, n = ai(), status()["answers"]
    post("enhanced", {"key": ""})
    post("enhanced", {"on": False})
    r = post("enhanced", {"on": True, "agree": True})
    say(r.status_code == 400, "Without a key it will not switch on")
    organise.run(app.store, w)
    say(None, "Switched off, the app's own matching takes over", f"{ai()} photos filed")
    (dst / enhanced.KEY_FILE).write_text(key)
    post("enhanced", {"on": True, "agree": True})
    (dst / enhanced.KEY_FILE).unlink()
    sc.enhanced.run(w)
    organise.run(app.store, w)
    say(ai() == held and status()["answers"] == n, "On again with no key or connection: saved answers still file the same photos, at no cost", f"{ai()} photos")
    # 8. one step takes it all back; a backup carries the answers
    b = post("backups").json
    say("name" in b, "Backup made and checked", b.get("name") or b)
    post("filing/take-back")
    say(ai() == 0 and mine(dst)[1] >= before[1], "Take it all back removed everything the app filed and none of yours")
    if "name" in b:
        r = post(f"backups/{b['name']}/restore")
        say(r.status_code == 200 and ai() == held and status()["answers"] == n, "Restoring the backup brought the filings and the saved answers back")
        say(key not in open(b["path"], "rb").read().decode("latin-1"), "The API key is not in the backup")
    say(mine(src) == real_before, "Your real data folder was not changed")
    say(None, "Request form the account accepted", {0: "full", 1: "without fallback", 2: "plain"}.get(form, "unknown"))
    say(None, "Total spent in this test", f"${status()['total']:.2f}")
    return finish(dst, lines, failed, began)


def finish(dst, lines, failed, began):
    lines.append(f"\n{'ALL CHECKS PASSED' if not failed else str(len(failed)) + ' CHECK(S) FAILED'} in {time.time() - began:.0f}s")
    print(lines[-1])
    report = dst / "live-test-report.txt"
    report.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"\nThe report is saved as {report}\nTo look at the result, start Buck Tracker on the copy: it is separate from your real data.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
