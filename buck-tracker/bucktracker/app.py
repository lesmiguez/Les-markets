"""Local web server: JSON API plus the static interface. Listens on this computer only."""
import errno
import hashlib
import json
import os
import re
import shutil
import threading
import uuid
from pathlib import Path

from flask import Flask, Response, jsonify, request, send_file, send_from_directory

from . import __version__, enhanced, weather, backup, catalog, core, identity, imaging, importer, likeness, organise, scan, seed
from .db import Store, UserError, get, insert, now, one, rows, season_label, season_of, setting, undo

LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]"}


def create_app(data_dir, app_dir=None, auto_scan=True):
    app = Flask(__name__, static_folder=None)
    app.json.sort_keys = False
    app.config["MAX_CONTENT_LENGTH"] = None
    store = Store(data_dir)
    app_dir = Path(app_dir or Path(__file__).resolve().parent.parent)
    static = Path(__file__).resolve().parent / "static"
    app.store, app.seed_problems = store, []

    shutil.rmtree(store.root / "tmp", ignore_errors=True)
    (store.root / "tmp").mkdir(exist_ok=True)
    (store.root / "inbox").mkdir(exist_ok=True)  # uploads waiting their turn; kept when the app closes
    with store.write() as con:
        if seed.available(app_dir) and not seed.loaded(con) and not one(con, "SELECT id FROM captures LIMIT 1"):
            app.seed_problems = seed.load(store, con, app_dir)
        seed.load_pending(con, app_dir)
    scanner = app.scanner = scan.Scanner(store, os.environ.get("BUCK_TRACKER_MODELS") or app_dir / "models")
    judge, angles = identity.Judge(), catalog.Angles()
    if auto_scan:
        scanner.start()  # carries on from the last finished photo

    keeper = app.keeper = weather.Keeper(store)

    def after_import():
        scanner.start()
        keeper.start()  # new photos can mean new days to fetch weather for
    if auto_scan:
        keeper.start()
    queue = app.queue = importer.Queue(store, after_import if auto_scan else lambda: None)
    queue.recover()
    queue.start()

    # ---------- safety ----------

    @app.before_request
    def local_only():
        host = request.host.rsplit(":", 1)[0] if not request.host.endswith("]") else request.host
        if host not in LOCAL_HOSTS:
            return jsonify(error="This tracker only answers on this computer."), 403
        # Other websites cannot set this header, so they cannot trigger changes here.
        if request.method not in ("GET", "HEAD") and request.headers.get("X-Buck-Tracker") != "1":
            return jsonify(error="Blocked request."), 403

    @app.after_request
    def headers(r):
        r.headers["X-Content-Type-Options"] = "nosniff"
        r.headers["Referrer-Policy"] = "no-referrer"
        r.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        r.headers["Content-Security-Policy"] = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'"
        if "Cache-Control" not in r.headers or not request.path.startswith("/media"):
            r.headers["Cache-Control"] = "no-store" if request.path.startswith("/api") else "no-cache"
        return r

    @app.errorhandler(UserError)
    def user_error(e):
        return jsonify(error=str(e)), 400

    @app.errorhandler(404)
    def missing(_):
        return jsonify(error="Not found."), 404

    @app.errorhandler(500)
    def crash(_):
        return jsonify(error="Something went wrong and nothing was saved. Details are in the Buck Tracker window."), 500

    @app.errorhandler(ValueError)
    @app.errorhandler(KeyError)
    @app.errorhandler(TypeError)
    def malformed(e):
        app.logger.exception("Bad request")
        return jsonify(error="That request was incomplete or invalid. Nothing was saved."), 400

    def body():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise UserError("Missing details.")
        return data

    def read(fn, *args, **kw):
        with store.connect() as con:
            return jsonify(fn(con, *args, **kw))

    def change(fn, *args, **kw):
        """Run one edit. SQLite's own integrity checks turn into a plain message."""
        import sqlite3
        try:
            with store.write() as con:
                last = "SELECT COALESCE(MAX(id), 0) FROM audit_log"
                before = con.execute(last).fetchone()[0]
                result = fn(con, *args, **kw)
                step = con.execute(last).fetchone()[0]
        except sqlite3.IntegrityError:
            raise UserError("That value isn't valid here. Nothing was saved.") from None
        if step > before and auto_scan:
            scanner.settle()  # an answer can make other visits certain, or doubtful
        return jsonify(ok=True, id=result if isinstance(result, int) else None, undo=step if step > before else None)

    def number(name):
        v = request.args.get(name)
        return int(v) if v else None

    # ---------- interface ----------

    @app.get("/")
    def index():
        return send_from_directory(static, "index.html")

    @app.get("/static/<path:name>")
    def assets(name):
        return send_from_directory(static, name)

    @app.get("/media/<kind>/<sha>")
    def media(kind, sha):
        with store.connect() as con:
            a = one(con, "SELECT * FROM assets WHERE sha256=?", sha)
        if not a or not (store.root / a["rel_path"]).exists():
            return jsonify(error="That photo file is missing."), 404
        if kind == "original":
            download = "download" in request.args
            safe = a["media_type"] if a["media_type"].startswith("image/") else "application/octet-stream"
            r = send_file(store.root / a["rel_path"], mimetype=safe, as_attachment=download, download_name=a["original_name"])
        elif kind in ("small", "large"):
            if a["decode_status"] == "unreadable":
                return jsonify(error="That file can't be displayed."), 404
            r = send_file(imaging.thumbnail(store, a, 480 if kind == "small" else 1280), mimetype="image/jpeg")
        else:
            return jsonify(error="Not found."), 404
        r.headers["Cache-Control"] = "private, max-age=31536000, immutable"
        return r

    # ---------- reading ----------

    @app.get("/api/ping")
    def ping():
        return jsonify(app="buck-tracker", version=__version__)

    app.quit, app.windowless = None, False  # set when started as a program rather than inside a test

    @app.post("/api/quit")
    def quit_():
        if not app.quit:
            raise UserError("Buck Tracker can't close itself here.")
        app.quit()
        return jsonify(ok=True)

    @app.get("/api/state")
    def state():
        with store.connect() as con:
            m = core.month(con)
            cams = rows(con, f"""SELECT cam.*, (SELECT COUNT(*) FROM captures c WHERE c.camera_id=cam.id AND {core.HAS_FILE}) photos,
                                        (SELECT MIN(ts) FROM captures c WHERE c.camera_id=cam.id AND {core.HAS_FILE}) first_ts,
                                        (SELECT MAX(ts) FROM captures c WHERE c.camera_id=cam.id AND {core.HAS_FILE}) last_ts FROM cameras cam ORDER BY name""")
            for c in cams:
                c["source_id"] = f"••••{c['source_id'][-4:]}" if c["source_id"] else None
            archive = find_archive(con)
            return jsonify(
                version=__version__, windowless=app.windowless, data_dir=str(store.root), upgraded=setting(con, "last_upgrade"), cameras=cams, seed=seed.status(con), seed_problems=app.seed_problems, archive=str(archive) if archive else None,
                settings={k: setting(con, k) for k in ("season_start_month", "encounter_gap_minutes", "backup_folder", "sensitivity")}, sightings=identity.counts(con),
                seasons=[{"id": s, "label": season_label(s)} for s in sorted(core.all_seasons(con) | {season_of(e["start_ts"], m) for e in rows(con, "SELECT start_ts FROM encounters")}, reverse=True)],
                bucks=rows(con, "SELECT id, code, nickname, color, status FROM bucks WHERE status<>'merged' ORDER BY code"), queues=core.queue_counts(con),
                proposals=len(core.open_proposals(con)), versions=len(core.version_links(con)),
                unassigned=con.execute("""SELECT COUNT(*) FROM encounters e WHERE status='active' AND NOT EXISTS
                                          (SELECT 1 FROM encounter_bucks b WHERE b.encounter_id=e.id AND b.state<>'rejected')""").fetchone()[0])

    @app.get("/api/overview")
    def overview():
        with store.connect() as con:
            return jsonify(bucks=[b for b in core.list_bucks(con) if b["status"] == "active"], recent=core.encounters(con, "e.status='active'", (), 6),
                           coverage=core.coverage(con), photos=con.execute(f"SELECT COUNT(*) FROM captures c WHERE version_of IS NULL AND {core.HAS_FILE}").fetchone()[0],
                           last_backup=(backup.listing(store, con) or [None])[0])

    @app.get("/api/catalog")
    def whole_catalog():
        return read(catalog.read, scanner.weights, angles)

    @app.post("/api/deer/closest")
    def closest():  # only reads; the list of photos can be too long for an address
        with store.connect() as con:
            return jsonify(catalog.closest(con, scanner.weights, judge, store, body()["ids"]))

    @app.get("/api/groups")
    def groups():
        """Visits that probably show the same buck. Proposals only: nothing is filed until a person says so."""
        with store.connect() as con:
            return jsonify(likeness.propose(con, scanner.weights, judge, store, scanner.working()))

    @app.post("/api/deer/<action>")
    def change_deer(action):
        """Who is in these photos. Every answer is one step that can be undone."""
        d = body()
        if action == "assign":
            return change(catalog.assign, d.get("ids") or [], d.get("buck_id"), d.get("state", "probable"), d.get("name"), d.get("maybe") or [])
        if action == "rule-out":
            return change(catalog.rule_out, d["ids"], int(d["buck_id"]))
        if action == "apart":
            return change(catalog.apart, d["ids"], d["others"])
        if action == "aside":
            return change(catalog.set_aside, d["ids"], d["how"])
        if action == "promote":
            return change(catalog.promote, d.get("ids") or [], d.get("rest") or [])
        if action == "view":
            return change(catalog.set_view, d["id"], d.get("view"))
        return missing(None)

    @app.post("/api/bucks/<int:pk>/name")
    def rename_buck(pk):
        return change(catalog.rename, pk, body().get("name"), body().get("key"))

    @app.get("/api/bucks/<int:pk>/lookalikes")
    def lookalikes(pk):
        with store.connect() as con:
            return jsonify(catalog.lookalikes(con, scanner.weights, judge, store, pk))

    @app.get("/api/bucks")
    def bucks():
        return read(core.list_bucks, "gallery" in request.args)

    @app.get("/api/bucks/<int:pk>")
    def buck(pk):
        return read(core.buck_detail, pk)

    @app.get("/api/encounters")
    def encounters():
        where, args = ["1"], []
        for name, sql in (("camera", "e.camera_id=?"), ("buck", "EXISTS (SELECT 1 FROM encounter_bucks b WHERE b.encounter_id=e.id AND b.buck_id=? AND b.state<>'rejected')")):
            if number(name):
                where.append(sql)
                args.append(number(name))
        with store.connect() as con:
            if request.args.get("season"):
                y, m = number("season"), core.month(con)
                where.append("e.start_ts>=? AND e.start_ts<?")
                args += [f"{y}-{m:02d}-01", f"{y + 1}-{m:02d}-01"]
            out = core.encounters(con, " AND ".join(where), args)
        wanted = request.args.get("state")
        out = [e for e in out if (e["state"] == wanted if wanted else e["status"] == "active")]
        at, size = number("offset") or 0, 60
        return jsonify(total=len(out), encounters=out[at:at + size])

    @app.get("/api/encounters/<int:pk>")
    def encounter(pk):
        def detail(con):
            e = core.encounter_detail(con, pk)
            e["conditions"] = weather.at(con, e["camera_id"], e["start_ts"])
            return e
        return read(detail)

    @app.get("/api/bursts")
    def bursts():
        return read(core.bursts, number("camera"))

    @app.get("/api/photos")
    def photos():
        q = request.args
        return read(core.list_photos, q.get("queue", "all"), number("camera"), number("buck"), q.get("from"), q.get("to"), q.get("light"), q.get("sort", "time"),
                    max(0, number("offset") or 0), min(300, max(1, number("limit") or 120)))

    @app.get("/api/photos/<int:pk>")
    def photo(pk):
        with store.connect() as con:
            get(con, "captures", pk, "photo")
            p = core.photos(con, [pk])[0]
            p["encounters"] = rows(con, "SELECT e.id, e.code, e.start_ts, e.end_ts FROM encounters e JOIN encounter_captures ec ON ec.encounter_id=e.id WHERE ec.capture_id=? AND e.status='active'", pk)
            return jsonify(p)

    @app.get("/api/matches")
    def matches():
        with store.connect() as con:
            unassigned = [e for e in core.encounters(con, "e.status='active'") if e["state"] == "unassigned"]
            proposals = core.open_proposals(con)
            for p in proposals:
                if p["pairs"]:
                    p["pairs"] = [identity.with_focus(con, [int(c) for c in pair.split("|")]) for pair in p["pairs"].split(";")]
            return jsonify(proposals=proposals, versions=core.version_links(con), unassigned=unassigned)

    @app.get("/api/scan")
    def scan_status():
        return jsonify(scanner.status())

    @app.post("/api/scan/<action>")
    def scan_action(action):
        if action not in ("pause", "resume"):
            return missing(None)
        scanner.pause(action == "pause")
        return jsonify(ok=True)

    @app.get("/api/sightings")
    def sightings():
        return read(identity.queue, request.args.get("status", "open"), request.args.get("tier"), max(0, number("offset") or 0), min(300, number("limit") or 60))

    @app.get("/api/sightings/<int:pk>")
    def sighting(pk):
        return read(identity.detail, scanner.weights, judge, pk)

    @app.post("/api/sightings/<int:pk>")
    def decide_sighting(pk):
        d = body()
        if d["answer"] == "separate":
            return change(identity.separate, pk, [int(i) for i in d["animals"]])
        if d["answer"] == "promote":
            return change(identity.promote, pk)
        return change(identity.decide, pk, d["answer"], d.get("buck_id"), d.get("state", "confirmed"), d.get("rationale"))

    @app.post("/api/sightings/not-bucks")
    def not_bucks():
        return change(identity.not_bucks, [int(i) for i in body()["ids"]])

    @app.get("/api/learning")
    def learning():
        with store.connect() as con:
            if not scanner.weights:
                return jsonify(problem=scanner.problem)
            return jsonify({k: v for k, v in judge.ready(con, scanner.weights)[1].items() if k not in ("coef",)})

    @app.get("/api/downloads")
    def downloads():
        return read(identity.wanted)

    @app.post("/api/downloads")
    def mark_downloads():
        d = body()
        return change(identity.mark_download, [int(i) for i in d["ids"]], d.get("state"))

    @app.get("/api/export/downloads.csv")
    def downloads_csv():
        with store.connect() as con:
            lines = ["Date,Time,Camera,Why,File name"] + [",".join('"' + str(v or "").replace('"', '""') + '"' for v in (
                p["ts"] and p["ts"][:10], p["ts"] and p["ts"][11:], p["camera"], p["why"], p["name"])) for p in identity.wanted(con)]
        return attachment("\ufeff" + "\r\n".join(lines), "photos-to-download.csv", "text/csv; charset=utf-8")

    @app.get("/api/bucks/<int:pk>/clearest")
    def clearest(pk):
        return read(identity.clear_photos, pk, number("season"), min(60, number("limit") or 24))

    @app.get("/api/activity")
    def activity():
        return read(core.activity, number("camera"), number("buck"), request.args.get("from"), request.args.get("to"))

    @app.get("/api/history")
    def history():
        return read(core.history, limit=200)

    # ---------- editing ----------

    @app.post("/api/bucks")
    def new_buck():
        return change(core.create_buck, body())

    @app.patch("/api/bucks/<int:pk>")
    def edit_buck(pk):
        return change(core.edit_buck, pk, body())

    @app.put("/api/bucks/<int:pk>/seasons/<int:season>")
    def edit_season(pk, season):
        return change(core.edit_season, pk, season, body())

    @app.post("/api/bucks/<int:pk>/merge")
    def merge_buck(pk):
        return change(core.merge_bucks, pk, int(body()["into"]))

    @app.post("/api/bucks/<int:pk>/split")
    def split_buck(pk):
        d = body()
        return change(core.split_buck, pk, [int(i) for i in d["encounters"]], str(d.get("nickname", "")))

    @app.post("/api/encounters")
    def new_encounter():
        return change(core.create_encounter, [int(i) for i in body()["captures"]])

    @app.patch("/api/encounters/<int:pk>")
    def edit_encounter(pk):
        return change(core.edit_encounter, pk, body())

    @app.post("/api/encounters/<int:pk>/buck")
    def encounter_buck(pk):
        d = body()
        return change(core.set_encounter_buck, pk, int(d["buck_id"]), d["state"], d.get("confidence"), d.get("rationale"))

    @app.post("/api/encounters/<int:pk>/<action>")
    def encounter_action(pk, action):
        d = body()
        if action == "split":
            return change(core.split_encounter, pk, int(d["capture_id"]))
        if action == "merge":
            return change(core.merge_encounters, pk, int(d["into"]))
        if action == "dismiss":
            return change(core.dismiss_encounter, pk, bool(d.get("dismissed", True)))
        return missing(None)

    @app.post("/api/photos/label")
    def label():
        d = body()
        ids = [int(i) for i in d["ids"]]

        def save(con):
            core.triage(con, ids, d["label"])
            if scanner.weights:
                scan.relabel(con, scanner.weights, ids)
        return change(save)

    @app.post("/api/photos/tag")
    def tag():
        d = body()
        return change(core.tag_photos, [int(i) for i in d["ids"]], d.get("buck_id"), d.get("state", "probable"), d.get("confidence"), d.get("rationale"),
                      d.get("box"), d.get("points"), d.get("animal_id"))

    @app.patch("/api/photos/<int:pk>")
    def edit_photo(pk):
        return change(core.edit_photo, pk, body())

    @app.delete("/api/animals/<int:pk>")
    def untag(pk):
        return change(core.remove_animal, pk)

    @app.post("/api/proposals/<int:pk>")
    def proposal(pk):
        with store.connect() as con:
            moving = get(con, "match_proposals", pk, "suggestion")["captures"]
        return change(identity.decide_change if moving else core.decide_proposal, pk, bool(body()["accept"]))

    @app.post("/api/versions/<int:pk>")
    def version(pk):
        return change(core.decide_version, pk, bool(body()["accept"]))

    @app.post("/api/history/<int:pk>/undo")
    def undo_entry(pk):
        def back(con):
            entry = get(con, "audit_log", pk, "history entry")
            if entry["action"] == "ai":
                return organise.take_back(con, pk)
            con.execute("SAVEPOINT earlier")
            try:
                undo(con, pk)
            except UserError:
                con.execute("ROLLBACK TO earlier")
                if not organise.step_back(con, entry):  # nothing the app filed was in the way
                    raise
                undo(con, pk)
        return change(back)

    # ---------- filing by itself ----------

    @app.get("/api/filing")
    def filing():
        with store.connect() as con:
            return jsonify({**organise.summary(con), "problem": scanner.problem, "testing": scanner.testing})

    @app.post("/api/filing/<action>")
    def filing_action(action):
        if action == "take-back":
            return change(organise.take_back)
        if action in ("on", "off"):
            def switch(con):
                con.execute("UPDATE settings SET value=? WHERE key='auto_file'", ("1" if action == "on" else "0",))
                if action == "on":
                    organise.release(con)
            r = change(switch)
            scanner.settle(0)
            return r
        if action == "test":
            scanner.test()
            return jsonify(ok=True)
        return missing(None)

    # ---------- enhanced recognition: off until the owner agrees, and never without a key and a limit ----------

    @app.get("/api/enhanced")
    def enhanced_status():
        with store.connect() as con:
            return jsonify(enhanced.status(con, store, scanner.weights, scanner.enhanced))

    @app.post("/api/enhanced")
    def enhanced_change():
        d = body()
        if "key" in d:
            enhanced.save_key(store, d["key"])

        def save(con):
            if "limit" in d:
                try:
                    limit = float(d["limit"])
                except (TypeError, ValueError):
                    raise UserError("Give the monthly limit as a number of dollars.") from None
                if not 0 <= limit <= 500:
                    raise UserError("Choose a monthly limit between 0 and 500 dollars.")
                con.execute("UPDATE settings SET value=? WHERE key='enhanced_limit'", (f"{limit:g}",))
            if "on" in d:
                if d["on"] and not d.get("agree"):
                    raise UserError("Enhanced recognition sends antler close-ups to Anthropic. It stays off until you agree to that.")
                if d["on"] and not enhanced.installed():
                    raise UserError("The add-on for enhanced recognition isn't installed yet. Close Buck Tracker, connect to the internet, and start it again.")
                if d["on"] and not enhanced.api_key(store):
                    raise UserError("Add your Anthropic API key first.")
                con.execute("UPDATE settings SET value=? WHERE key='enhanced'", ("1" if d["on"] else "0",))
        r = change(save)
        if auto_scan and ("on" in d or "limit" in d or d.get("key")):
            scanner.settle(0)  # look again now: with the new answers, or without them
        return r

    # ---------- weather and moon ----------

    @app.get("/api/weather")
    def weather_status():
        with store.connect() as con:
            return jsonify(weather.status(con, keeper))

    @app.post("/api/weather")
    def weather_change():
        d = body()

        def save(con):
            for c in d.get("cameras", []):
                get(con, "cameras", int(c["id"]))
                try:
                    lat, lon = (None if c.get(k) in (None, "") else float(c[k]) for k in ("latitude", "longitude"))
                except (TypeError, ValueError):
                    raise UserError("Give the place as two numbers, such as 38.5731 and -92.1735.") from None
                if (lat is None) != (lon is None) or (lat is not None and not (-90 <= lat <= 90 and -180 <= lon <= 180)):
                    raise UserError("Give both numbers: latitude between -90 and 90, longitude between -180 and 180.")
                con.execute("UPDATE cameras SET latitude=?, longitude=?, timezone=CASE WHEN latitude IS ? AND longitude IS ? THEN timezone ELSE '' END WHERE id=?", (lat, lon, lat, lon, int(c["id"])))
            if "on" in d:
                con.execute("UPDATE settings SET value=? WHERE key='weather'", ("1" if d["on"] else "0",))
        r = change(save)
        if auto_scan:
            keeper.start()
        return r

    @app.get("/api/patterns")
    def patterns():
        who = request.args.get("who")
        return read(weather.patterns, number("camera"), number("buck"), number("season"), who if who == "confirmed" else "all")

    @app.post("/api/cameras")
    def new_camera():
        name = str(body().get("name", "")).strip()
        if not name:
            raise UserError("Give the camera a name.")
        return change(lambda con: insert(con, "cameras", name=name, location=str(body().get("location", ""))) if not one(con, "SELECT id FROM cameras WHERE name=?", name) else refuse("A camera with that name already exists."))

    def refuse(message):
        raise UserError(message)

    @app.patch("/api/cameras/<int:pk>")
    def edit_camera(pk):
        d = {k: str(v).strip() for k, v in body().items() if k in ("name", "location", "timezone", "notes")}
        if not d or ("name" in d and not d["name"]):
            raise UserError("Give the camera a name.")

        def save(con):
            get(con, "cameras", pk)
            if "name" in d and one(con, "SELECT id FROM cameras WHERE name=? AND id<>?", d["name"], pk):
                raise UserError("A camera with that name already exists.")
            con.execute(f"UPDATE cameras SET {','.join(k + '=?' for k in d)} WHERE id=?", [*d.values(), pk])
        return change(save)

    @app.patch("/api/settings")
    def settings():
        d = body()

        def save(con):
            if "sensitivity" in d:
                if d["sensitivity"] not in ("cautious", "balanced", "likely"):
                    raise UserError("Unknown choice.")
                con.execute("UPDATE settings SET value=? WHERE key='sensitivity'", (d["sensitivity"],))
                if scanner.weights:
                    scan.resort(con, scanner.weights)
            for k, (low, high) in {"season_start_month": (1, 12), "encounter_gap_minutes": (1, 240)}.items():
                if k in d:
                    if not low <= int(d[k]) <= high:
                        raise UserError(f"Choose a value between {low} and {high}.")
                    con.execute("UPDATE settings SET value=? WHERE key=?", (str(int(d[k])), k))
            if "backup_folder" in d:
                p = str(d["backup_folder"]).strip().strip('"')
                if p and not (Path(p).is_absolute() and Path(p).is_dir()):
                    raise UserError("That folder doesn't exist on this computer. Create it first, then paste its full path.")
                con.execute("UPDATE settings SET value=? WHERE key='backup_folder'", (p,))
        return change(save)

    # ---------- importing ----------

    def find_archive(con):
        """The original export, if it has been placed beside the app and still has photos we lack."""
        s = seed.status(con)
        path = app_dir / "source" / "tactacam-reveal-export.zip"
        return path if s["present"] < s["expected"] and path.exists() else None

    uploads = threading.Lock()

    def inbox(token):
        path = store.root / "inbox" / token
        if not re.fullmatch(r"[0-9a-f]{32}", token) or not path.is_dir():
            raise UserError("That upload has expired. Start again.")
        return path

    def launch(label, sources, camera):
        with store.write() as con:
            if camera:
                get(con, "cameras", camera)
            pk = importer.add(store, con, label, sources, camera)
        queue.start()
        return jsonify(ok=True, id=pk)

    @app.post("/api/import/begin")
    def begin():
        """Open an upload. The same key finds an earlier unfinished upload, so it can carry on part way."""
        key = str((request.get_json(silent=True) or {}).get("key") or "")
        token = hashlib.md5(key.encode()).hexdigest() if key else uuid.uuid4().hex
        path = store.root / "inbox" / token
        path.mkdir(exist_ok=True)
        os.utime(path)
        return jsonify(token=token, have=sum(f.stat().st_size for f in path.glob("*.zip")) if key else 0)

    @app.post("/api/import/<token>/file")
    def receive(token):
        """Add a file, or the next piece of one when `index` and `offset` are given. Answers with how much has arrived."""
        name, index, offset = request.args.get("name", "photo.jpg")[:300], number("index"), number("offset") or 0
        try:
            with uploads:
                folder = inbox(token)
                n = index if index is not None else len(list(folder.glob("*.name")))
                path = folder / f"{n:06d}{'.zip' if name.lower().endswith('.zip') else '.bin'}"
                have = path.stat().st_size if path.exists() else 0
                if offset != have:
                    return jsonify(have=have)
                try:
                    with open(path, "ab") as f:
                        shutil.copyfileobj(request.stream, f, 1 << 20)
                except OSError:
                    os.truncate(path, have)  # keep only whole pieces
                    raise
                (folder / f"{n:06d}.name").write_text(name, "utf-8")
                return jsonify(ok=True, have=path.stat().st_size)
        except OSError as e:
            if e.errno == errno.ENOSPC:
                raise UserError("This computer is out of free space, so the upload stopped. Nothing was lost.") from None
            raise

    @app.post("/api/import/<token>/run")
    def run_upload(token):
        d = request.get_json(silent=True) or {}
        with uploads:
            folder = inbox(token)
            files = [(p, p.with_suffix(".name").read_text("utf-8")) for p in sorted(folder.iterdir()) if p.suffix != ".name"]
            if not files:
                shutil.rmtree(folder, ignore_errors=True)
                raise UserError("No files were received.")
            if "bytes" in d and int(d["bytes"]) != sum(p.stat().st_size for p, _ in files):
                raise UserError("The upload didn't arrive complete. Add it again to continue where it stopped.")
            job = folder.with_name(f"job-{uuid.uuid4().hex}")
            folder.rename(job)
        label = files[0][1] if len(files) == 1 else f"{len(files)} files"
        try:
            return launch(label, [(job / p.name, name) for p, name in files], d.get("camera_id"))
        except BaseException as e:
            shutil.rmtree(job, ignore_errors=True)
            if isinstance(e, UserError):  # leave a visible trace, so a refused file is never simply missing
                with store.write() as con:
                    insert(con, "imports", source_name=label, status="failed", started_at=now(), completed_at=now(), message=str(e))
            raise

    @app.post("/api/import/path")
    def import_path():
        d = body()
        path = Path(str(d.get("path", "")).strip().strip('"'))
        if not path.is_absolute():
            raise UserError("Paste the full path, for example C:\\Users\\You\\Downloads\\export.zip")
        if store.root == path.resolve() or store.root in path.resolve().parents:
            raise UserError("That folder is the tracker's own storage. Choose the original export instead.")
        with store.connect() as con:
            for r in rows(con, "SELECT id, sources FROM imports WHERE status IN ('queued','running')"):
                if json.loads(r["sources"])[0][0] == str(path):
                    return jsonify(ok=True, id=r["id"])  # pressed twice: it is already in the queue
        return launch(path.name, [(path, None)], d.get("camera_id"))

    @app.post("/api/imports/<int:pk>/<action>")
    def manage_import(pk, action):
        if action not in ("retry", "remove"):
            raise UserError("Unknown action.")
        with store.write() as con:
            getattr(importer, action)(store, con, pk)
        queue.start()
        return jsonify(ok=True)

    @app.get("/api/progress")
    def progress():
        """Everything a page needs to stay current, cheap enough to ask for every second or two."""
        with store.connect() as con:
            jobs = rows(con, """SELECT id, source_name, status, total, processed, imported, duplicate, damaged, rejected, message, sources<>'' can_retry FROM imports
                                WHERE status IN ('queued','running') OR (status='failed' AND sources<>'') ORDER BY id""")
            stamp = con.execute("""SELECT (SELECT COUNT(*) FROM assets)||'.'||(SELECT COUNT(*) FROM scans)||'.'||(SELECT COALESCE(MAX(id),0) FROM tracks)||'.'||(SELECT COUNT(*) FROM tracks)
                ||'.'||(SELECT COUNT(*) FROM audit_log)||'.'||(SELECT COUNT(*) FROM audit_log WHERE undone_by IS NOT NULL)||'.'||(SELECT COUNT(*) FROM imports WHERE status NOT IN ('queued','running'))""").fetchone()[0]
        return jsonify(scan=scanner.status(), imports=jobs, stamp=stamp)

    @app.get("/api/imports")
    def imports():
        with store.connect() as con:
            out = rows(con, "SELECT i.*, c.name camera FROM imports i LEFT JOIN cameras c ON c.id=i.camera_id ORDER BY i.id DESC LIMIT 100")
            known = seed.expected_archive_sha(con)
            for i in out:
                i["is_catalogued_archive"] = bool(known and i["source_sha256"] == known)
                i.pop("source_sha256")
                i["can_retry"] = bool(i.pop("sources")) and i["status"] == "failed"
            return jsonify(out)

    @app.get("/api/imports/<int:pk>/problems")
    def problems(pk):
        return read(lambda con: rows(con, "SELECT name, result, detail FROM import_items WHERE import_id=? AND result IN ('damaged','rejected') ORDER BY id LIMIT 500", pk))

    # ---------- backup and export ----------

    @app.get("/api/backups")
    def backups():
        with store.connect() as con:
            return jsonify(folder=str(backup.folder(store, con)), backups=backup.listing(store, con))

    @app.post("/api/backups")
    def make_backup():
        return jsonify(backup.create(store))

    def backup_path(name):
        with store.connect() as con:
            if name not in {b["name"] for b in backup.listing(store, con)}:
                raise UserError("That backup is no longer in the backup folder.")
            return backup.folder(store, con) / name

    @app.get("/api/backups/<name>")
    def download_backup(name):
        return send_file(backup_path(name), as_attachment=True)

    def restored(path):
        result = backup.restore(store, path)
        judge.key = judge.seen = None
        if scanner.weights:
            scanner.weights.like.pad = None  # the photos may be different ones now
        with store.write() as con:
            seed.load_pending(con, app_dir)
        if auto_scan:
            scanner.start()
        return result

    @app.post("/api/backups/<name>/restore")
    def restore_backup(name):
        return jsonify(restored(backup_path(name)))

    @app.post("/api/restore")
    def restore_upload():
        path = store.root / "tmp" / f"restore-{uuid.uuid4().hex}.zip"
        try:
            with open(path, "wb") as f:
                shutil.copyfileobj(request.stream, f, 1 << 20)
            return jsonify(restored(path))
        finally:
            path.unlink(missing_ok=True)

    @app.post("/api/verify")
    def verify():
        return read(lambda con: backup.check_originals(store, con))

    def attachment(text, name, kind):
        return Response(text, mimetype=kind, headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/api/export/<what>")
    def export(what):
        with store.connect() as con:
            if what == "sightings.csv":
                return attachment(backup.sightings_csv(con), "buck-sightings.csv", "text/csv; charset=utf-8")
            if what == "data.json":
                return attachment(backup.export_json(con), "buck-tracker-data.json", "application/json")
        return missing(None)

    @app.get("/api/export/import-<int:pk>.csv")
    def export_import(pk):
        with store.connect() as con:
            get(con, "imports", pk)
            return attachment(backup.import_csv(con, pk), f"import-{pk}-report.csv", "text/csv; charset=utf-8")

    return app


def default_data_dir():
    """Outside the app folder (so updates can't touch it) and outside Documents (which OneDrive often uploads)."""
    return os.environ.get("BUCK_TRACKER_DATA") or Path.home() / "BuckTrackerData"
