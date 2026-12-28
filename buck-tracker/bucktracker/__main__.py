"""Start Buck Tracker and open it in the default browser."""
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

from waitress import create_server

from . import __version__
from .app import create_app, default_data_dir
from .db import UserError

HOST, PORT = "127.0.0.1", int(os.environ.get("BUCK_TRACKER_PORT", 8765))


def running_version(port):
    """The version of Buck Tracker already answering on this port, or None."""
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"http://{HOST}:{port}/api/ping", timeout=2) as r:
            d = json.load(r)
            return d.get("version", "?") if d.get("app") == "buck-tracker" else None
    except (OSError, ValueError, AttributeError):
        return None


def browsers():
    """Programs that can show a page in a window of its own, without tabs or an address bar. Edge is on every Windows computer."""
    roots = [os.environ.get(k) for k in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA")]
    return [Path(r) / tail for tail in (Path("Microsoft/Edge/Application/msedge.exe"), Path("Google/Chrome/Application/chrome.exe")) for r in roots if r]


def show(url, window):
    if window:
        for exe in browsers():
            if exe.exists():
                try:
                    subprocess.Popen([str(exe), f"--app={url}"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    return
                except OSError:
                    pass
    webbrowser.open(url)


def ask_to_close(port):
    """An older version is still running in the background after an update. Ask it to close, and wait until it has."""
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        opener.open(urllib.request.Request(f"http://{HOST}:{port}/api/quit", data=b"{}", headers={"X-Buck-Tracker": "1", "Content-Type": "application/json"}), timeout=5).close()
    except OSError:
        return False
    for _ in range(40):
        time.sleep(.25)
        if running_version(port) is None:
            return True
    return False


def main(window=False):
    """`window`: started from the icon. Opens in a window of its own and keeps running quietly until it is closed from Settings."""
    window = window or "--app" in sys.argv
    look = "--no-browser" not in sys.argv
    old = running_version(PORT)
    if old == __version__ or (old and not ask_to_close(PORT)):
        print("Buck Tracker is already running. Opening it.")
        if look:
            show(f"http://{HOST}:{PORT}/", window)
        return 0
    port = PORT
    while port < PORT + 20:  # another program may own the usual port
        with socket.socket() as s:
            if s.connect_ex((HOST, port)) != 0:
                break
        port += 1
    try:
        app = create_app(default_data_dir())
    except UserError as e:
        print(f"\n  {e}\n")
        if window:
            from .launch import tell
            tell(str(e))
        return 1
    server = create_server(app, host=HOST, port=port, threads=8, max_request_body_size=64 * 1024 ** 3, channel_timeout=3600)
    app.windowless = window
    app.quit = lambda: threading.Timer(0.4, os._exit, [0]).start()  # the same as closing the window: every change is already saved when it is made
    url = f"http://{HOST}:{port}/"
    print(f"\n  Buck Tracker {__version__} is running at {url}\n  Your data: {app.store.root}\n\n  " + ("Close it from Settings when you're done." if window else "Keep this window open while you use it. Close it, or press Ctrl+C, to stop.") + "\n", flush=True)
    if look:
        threading.Timer(0.6, show, [url, window]).start()
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    print("  Stopped. Everything is saved.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
