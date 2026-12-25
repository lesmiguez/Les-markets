"""Verified backup, restore and exports. Restore only ever adds original photos; it never deletes any."""
import csv
import hashlib
import io
import json
import os
import re
import sqlite3
import zipfile
import zlib
from datetime import datetime
from pathlib import Path

from . import __version__
from .core import sightings
from .db import MIGRATIONS, UserError, migrate, now, one, rows, season_label, setting
from .importer import file_sha

DB_NAME, MANIFEST = "bucktracker.sqlite3", "backup.json"
ORIGINAL = re.compile(r"^originals/[0-9a-f]{2}/([0-9a-f]{64})\.[a-z]{2,4}$")


def folder(store, con):
    chosen = setting(con, "backup_folder")
    return Path(chosen) if chosen else store.root / "backups"


def snapshot(store, target):
    target.unlink(missing_ok=True)
    src, dst = store.open(), sqlite3.connect(target)
    try:
        src.backup(dst)
        dst.execute("PRAGMA journal_mode=DELETE")
    finally:
        dst.close()
        src.close()


def create(store, label="backup"):
    """Write one self-contained ZIP: database, every original photo, and checksums."""
    with store.exclusive():
        with store.connect() as con:
            out = folder(store, con)
            assets = rows(con, "SELECT sha256, rel_path, original_name FROM assets")
        try:
            out.mkdir(parents=True, exist_ok=True)
        except OSError:
            raise UserError(f"The backup folder {out} is not available. Is the drive connected?") from None
        base = f"BuckTracker-{label}-{datetime.now():%Y%m%d-%H%M%S}"
        path, n = out / f"{base}.zip", 2
        while path.exists():
            path, n = out / f"{base}-{n}.zip", n + 1
        db_copy, partial = store.root / "tmp" / "snapshot.sqlite3", path.with_suffix(".partial")
        missing = [a["original_name"] for a in assets if not (store.root / a["rel_path"]).exists()]
        try:
            snapshot(store, db_copy)
            with zipfile.ZipFile(partial, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
                z.write(db_copy, DB_NAME, zipfile.ZIP_DEFLATED)
                for a in assets:
                    if (store.root / a["rel_path"]).exists():
                        z.write(store.root / a["rel_path"], a["rel_path"])
                z.writestr(MANIFEST, json.dumps({"app": "buck-tracker", "version": __version__, "created": now(), "schema": len(MIGRATIONS),
                                                 "db_sha256": file_sha(db_copy), "photos": len(assets) - len(missing), "missing": missing}, indent=1))
            problems = verify(partial)
            if problems:
                raise UserError("The backup failed its own check and was discarded: " + problems[0])
            os.replace(partial, path)
        finally:
            db_copy.unlink(missing_ok=True)
            partial.unlink(missing_ok=True)
        return {"name": path.name, "path": str(path), "bytes": path.stat().st_size, "photos": len(assets) - len(missing), "missing": missing}


def read_manifest(z):
    try:
        m = json.loads(z.read(MANIFEST))
        if m["app"] == "buck-tracker":
            return m
    except (KeyError, ValueError, TypeError):
        pass
    raise UserError("That file is not a Buck Tracker backup.")


def verify(path):
    """Re-read every byte and compare with the checksums. Returns problems found."""
    problems, count = [], 0
    try:
        with zipfile.ZipFile(path) as z:
            m = read_manifest(z)
            for i in z.infolist():
                if i.filename in (MANIFEST, DB_NAME):
                    continue
                match = ORIGINAL.match(i.filename)
                if not match:
                    problems.append(f"Unexpected file {i.filename[:80]}")
                elif digest(z, i) != match[1]:
                    problems.append(f"{i.filename} is damaged")
                count += 1
            if DB_NAME not in z.namelist() or digest(z, DB_NAME) != m["db_sha256"]:
                problems.append("The database copy is damaged")
            if count != m["photos"]:
                problems.append(f"Expected {m['photos']} photos, found {count}")
    except (zipfile.BadZipFile, zlib.error, OSError, EOFError):
        problems.append("The ZIP is incomplete or damaged")
    return problems


def digest(z, entry):
    h = hashlib.sha256()
    with z.open(entry) as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def restore(store, path):
    """Check everything first, take a safety backup, then swap the database contents in place."""
    with store.connect() as con:
        if one(con, "SELECT id FROM imports WHERE status IN ('queued','running')"):
            raise UserError("Nothing was changed. Photos are still being imported. Let that finish, or remove it from the queue, then restore.")
    with store.exclusive():
        problems = verify(path)
        if problems:
            raise UserError("Nothing was changed. " + problems[0] + ".")
        incoming = store.root / "tmp" / "incoming.sqlite3"
        incoming.unlink(missing_ok=True)
        try:
            with zipfile.ZipFile(path) as z:
                incoming.write_bytes(z.read(DB_NAME))
                src = sqlite3.connect(incoming, isolation_level=None)
                src.row_factory = sqlite3.Row
                try:
                    try:
                        if src.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or src.execute("PRAGMA foreign_key_check").fetchone():
                            raise UserError("Nothing was changed. The database inside that backup is damaged.")
                        wanted = rows(src, "SELECT rel_path, sha256 FROM assets")
                        present = set(z.namelist())
                        absent = [a for a in wanted if a["rel_path"] not in present and not (store.root / a["rel_path"]).exists()]
                        if any(not ORIGINAL.match(a["rel_path"]) and not re.match(r"^originals/[0-9a-f]{2}/[0-9a-f]{64}\.?[a-z]*$", a["rel_path"]) for a in wanted):
                            raise UserError("Nothing was changed. That backup lists files outside the photo folder.")
                        migrate(src)
                    except sqlite3.DatabaseError:
                        raise UserError("Nothing was changed. The database inside that backup is damaged.") from None
                    safety = create(store, "before-restore")
                    for name in present:
                        if ORIGINAL.match(name) and not (store.root / name).exists():
                            dest = store.root / name
                            dest.parent.mkdir(parents=True, exist_ok=True)
                            tmp = dest.with_name(dest.name + ".tmp")
                            tmp.write_bytes(z.read(name))
                            os.replace(tmp, dest)
                    live = store.open()
                    try:
                        keep = setting(live, "backup_folder")
                        live.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                        src.backup(live)
                        live.execute("UPDATE settings SET value=? WHERE key='backup_folder'", (keep,))
                        live.execute("UPDATE imports SET status='failed', sources='', message='This import was unfinished when the backup was made. Import the file again to finish it.' WHERE status IN ('queued','running')")
                    finally:
                        live.close()
                finally:
                    src.close()
        finally:
            incoming.unlink(missing_ok=True)
        return {"photos": len(wanted), "missing": len(absent), "safety": safety["name"]}


def listing(store, con):
    try:
        files = sorted(folder(store, con).glob("BuckTracker-*.zip"), key=lambda p: p.stat().st_mtime, reverse=True)
        return [{"name": p.name, "bytes": p.stat().st_size, "at": datetime.fromtimestamp(p.stat().st_mtime).replace(microsecond=0).isoformat()} for p in files]
    except OSError:
        return []


def check_originals(store, con):
    """Re-hash every stored original against the fingerprint taken when it was imported."""
    bad = []
    assets = rows(con, "SELECT sha256, rel_path, original_name FROM assets")
    for a in assets:
        p = store.root / a["rel_path"]
        if not p.exists():
            bad.append({"name": a["original_name"], "problem": "missing"})
        elif file_sha(p) != a["sha256"]:
            bad.append({"name": a["original_name"], "problem": "changed"})
    return {"checked": len(assets), "problems": bad}


def to_csv(header, data):
    f = io.StringIO()
    w = csv.writer(f)
    w.writerow(header)
    for r in data:
        # A leading = + - @ would run as a formula when opened in Excel.
        w.writerow([f"'{v}" if isinstance(v, str) and v[:1] in "=+-@\t" else v for v in r])
    return "\ufeff" + f.getvalue()


def sightings_csv(con):
    names = {b["id"]: b for b in rows(con, "SELECT * FROM bucks")}
    return to_csv(["Buck ID", "Nickname", "Season", "State", "Confidence", "First seen (camera time)", "Last seen (camera time)", "Camera", "Encounter", "Source", "Reasoning"], [
        [names[s["buck_id"]]["code"], names[s["buck_id"]]["nickname"], season_label(s["season"]), s["state"], s["confidence"], s["first_seen"], s["last_seen"],
         s["camera"], s["code"], s["source"], s["rationale"]] for s in sightings(con)])


def import_csv(con, import_id):
    return to_csv(["File", "Result", "Detail", "SHA-256"], [[r["name"], r["result"], r["detail"], r["sha256"] or ""] for r in rows(
        con, "SELECT * FROM import_items WHERE import_id=? ORDER BY id", import_id)])


EXPORT_TABLES = ("cameras", "imports", "captures", "assets", "bucks", "buck_seasons", "encounters", "encounter_captures", "encounter_bucks", "detections",
                 "match_proposals", "version_links", "tracks", "animals", "verdicts", "apart", "downloads", "audit_log")


def export_json(con):
    data = {"app": "buck-tracker", "version": __version__, "exported": now(), "schema": one(con, "PRAGMA user_version")["user_version"]}
    for t in EXPORT_TABLES:
        data[t] = rows(con, f"SELECT * FROM {t} ORDER BY id")
        for r in data[t]:
            r.pop("signature", None)
            r.pop("look", None)
            for k in ("detail", "wide", "lines"):
                r.pop(k, None)
            r.pop("sources", None)
    return json.dumps(data, indent=1)
