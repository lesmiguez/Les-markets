"""Start Buck Tracker and open it in the default browser."""
import json
import os
import socket
import sys
import threading
import urllib.request
import webbrowser

from waitress import create_server

from . import __version__
from .app import create_app, default_data_dir
from .db import UserError

HOST, PORT = "127.0.0.1", int(os.environ.get("BUCK_TRACKER_PORT", 8765))


def already_running(port):
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"http://{HOST}:{port}/api/ping", timeout=2) as r:
            return json.load(r).get("app") == "buck-tracker"
    except (OSError, ValueError, AttributeError):
        return False


def main():
    show = "--no-browser" not in sys.argv
    if already_running(PORT):
        print("Buck Tracker is already running. Opening it in your browser.")
        if show:
            webbrowser.open(f"http://{HOST}:{PORT}/")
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
        return 1
    server = create_server(app, host=HOST, port=port, threads=8, max_request_body_size=64 * 1024 ** 3, channel_timeout=3600)
    url = f"http://{HOST}:{port}/"
    print(f"\n  Buck Tracker {__version__} is running at {url}\n  Your data: {app.store.root}\n\n  Keep this window open while you use it. Close it, or press Ctrl+C, to stop.\n", flush=True)
    if show:
        threading.Timer(0.6, webbrowser.open, [url]).start()
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    print("  Stopped. Everything is saved.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
