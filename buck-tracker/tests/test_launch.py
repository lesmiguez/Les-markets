"""Starting from the icon: no window to print to, installs after an update, icons made once, and closing from Settings."""
import subprocess
import sys
from pathlib import Path

import pytest

from bucktracker import __main__ as start
from bucktracker import launch
from bucktracker.app import create_app

HEAD = {"X-Buck-Tracker": "1"}


def test_closing_is_only_offered_when_started_as_a_program(tmp_path):
    app = create_app(tmp_path / "d", auto_scan=False)
    c = app.test_client()
    assert c.get("/api/state").get_json()["windowless"] is False
    assert c.post("/api/quit", json={}, headers=HEAD).status_code == 400
    assert c.post("/api/quit", json={}).status_code == 403  # another website can't close it
    asked = []
    app.quit, app.windowless = lambda: asked.append(1), True
    assert c.post("/api/quit", json={}, headers=HEAD).get_json() == {"ok": True} and asked == [1]
    assert c.get("/api/state").get_json()["windowless"] is True


def test_what_an_update_needs_is_installed_once(tmp_path, monkeypatch):
    home, ran = tmp_path / "venv", []
    (home / "Scripts").mkdir(parents=True)
    monkeypatch.setattr(launch, "venv", lambda: home)
    monkeypatch.setattr(launch.subprocess, "run", lambda cmd, **k: ran.append(cmd) or subprocess.CompletedProcess(cmd, 0))
    assert launch.ensure() and len(ran) == 2 and all("--only-binary=:all:" in c for c in ran)
    assert (home / "installed.txt").read_bytes() == (launch.APP / "requirements.txt").read_bytes()
    assert launch.ensure() and len(ran) == 2  # nothing changed: nothing is run
    (home / "installed.txt").write_text("older")
    monkeypatch.setattr(launch.subprocess, "run", lambda cmd, **k: subprocess.CompletedProcess(cmd, 1))
    assert not launch.ensure() and (home / "installed.txt").read_text() == "older"  # no internet: it says so instead of starting half-updated
    (home / "installed.txt").write_bytes((launch.APP / "requirements.txt").read_bytes())
    (home / "installed-enhanced.txt").write_text("older")
    assert launch.ensure()  # the optional add-on never stops it starting


def test_icons_are_made_once_and_again_only_if_the_folder_moves(tmp_path, monkeypatch):
    home, ran = tmp_path / "venv", []
    home.mkdir()
    monkeypatch.setattr(launch, "venv", lambda: home)
    monkeypatch.setattr(launch.subprocess, "run", lambda cmd, **k: ran.append((cmd, k["env"])) or subprocess.CompletedProcess(cmd, 0))
    assert launch.shortcuts() and not launch.shortcuts() and len(ran) == 1
    cmd, env = ran[0]
    assert cmd[0] == "powershell" and "bucktracker.launch" in cmd[-1] and str(launch.APP) not in cmd[-1]  # paths go by the environment, never into the command
    assert env["BT_APP"] == str(launch.APP) and env["BT_TARGET"].endswith("pythonw.exe") and Path(env["BT_ICON"]).exists()
    (home / "shortcuts.txt").write_text("C:/somewhere/else")
    assert launch.shortcuts() and len(ran) == 2
    monkeypatch.setattr(launch.subprocess, "run", lambda cmd, **k: subprocess.CompletedProcess(cmd, 1))
    assert not launch.shortcuts(force=True) and (home / "shortcuts.txt").read_text() == str(launch.APP)


def test_it_opens_in_a_window_of_its_own_when_it_can(tmp_path, monkeypatch):
    opened, edge = [], tmp_path / "Microsoft/Edge/Application/msedge.exe"
    monkeypatch.setattr(start.subprocess, "Popen", lambda cmd, **k: opened.append(cmd))
    monkeypatch.setattr(start.webbrowser, "open", lambda url: opened.append(url))
    for k in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
        monkeypatch.setenv(k, str(tmp_path))
    start.show("http://127.0.0.1:1/", True)
    assert opened == ["http://127.0.0.1:1/"]  # no such browser here: the usual one
    edge.parent.mkdir(parents=True)
    edge.write_text("")
    start.show("http://127.0.0.1:1/", True)
    start.show("http://127.0.0.1:1/", False)
    assert opened[1] == [str(edge), "--app=http://127.0.0.1:1/"] and opened[2] == "http://127.0.0.1:1/"


@pytest.mark.skipif(sys.platform == "win32", reason="starts real programs")
def test_started_without_a_window_it_runs_and_closes_when_asked(tmp_path):
    import json
    import os
    import socket
    import time
    import urllib.request
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "BUCK_TRACKER_DATA": str(tmp_path / "d"), "BUCK_TRACKER_PORT": str(port), "LOCALAPPDATA": str(tmp_path)}
    code = "import sys; from bucktracker import launch; launch.ensure = lambda: True; sys.argv.append('--no-browser'); sys.exit(launch.main())"
    p = subprocess.Popen([sys.executable, "-c", code], env=env, cwd=launch.APP, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(120):
            if start.running_version(port):
                break
            time.sleep(.25)
        assert start.running_version(port) == start.__version__
        state = json.load(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://127.0.0.1:{port}/api/state"))
        assert state["windowless"] is True
        assert start.ask_to_close(port) and p.wait(10) == 0 and start.running_version(port) is None
        assert "is running at" in (tmp_path / "BuckTracker" / "buck-tracker.log").read_text()
    finally:
        p.kill()
