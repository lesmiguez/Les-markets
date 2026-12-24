"""Bulk import: ZIPs, folders and single files. Idempotent by SHA-256; sources are only ever read."""
import errno
import hashlib
import json
import os
import re
import shutil
import stat
import threading
import time
import traceback
import zipfile
import zlib
from collections import Counter
from datetime import datetime
from pathlib import Path, PurePosixPath

from . import imaging
from .db import UserError, insert, now, one, rows, setting, shift, transaction

IMAGE_EXT = {".jpg", ".jpeg", ".webp", ".png", ".tif", ".tiff"}
MAX_FILE = 80 * 1024 * 1024
MAX_ENTRIES = 100_000
REVEAL = re.compile(r"^(?P<cam>\d{8,20})-\d+-\d+-(?P<ts>\d{14})(?:-[A-Z]+)?-W(?P<seq>\d+)", re.I)
ISO = re.compile(r"(\d{4})-(\d{2})-(\d{2})[T_ ](\d{2})[-:.](\d{2})[-:.](\d{2})")


def parse_name(name):
    """Return (camera source id, local timestamp, raw text, provenance)."""
    base = PurePosixPath(name.replace("\\", "/")).name
    m = REVEAL.match(base)
    if m:
        try:
            return m["cam"], datetime.strptime(m["ts"], "%m%d%Y%H%M%S").isoformat(), m["ts"], "REVEAL filename"
        except ValueError:
            return m["cam"], None, m["ts"], "unknown"
    m = ISO.search(base)
    if m:
        try:
            return None, datetime(*map(int, m.groups())).isoformat(), m[0], "filename"
        except ValueError:
            pass
    return None, None, None, "unknown"


def file_sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def unsafe_reason(info):
    name = info.orig_filename
    parts = re.split(r"[\\/]", name)
    if name.startswith(("/", "\\")) or ".." in parts or re.match(r"^[A-Za-z]:", name) or "\0" in name:
        return "unsafe path in ZIP"
    if stat.S_ISLNK(info.external_attr >> 16):
        return "symbolic link in ZIP"
    if info.flag_bits & 1:
        return "password-protected entry"
    if info.file_size > MAX_FILE:
        return "file is unreasonably large"
    if info.file_size > 1_000_000 and info.file_size > 200 * max(1, info.compress_size):
        return "suspicious compression ratio"
    return None


def scan(path, display=None):
    """List (label, reader, rejection) for one source without extracting anything to disk."""
    path = Path(path)
    if path.is_dir():
        for root, dirs, files in os.walk(path, followlinks=False):
            dirs.sort()
            for f in sorted(files):
                p = Path(root) / f
                label = p.relative_to(path).as_posix()
                if p.is_symlink():
                    yield label, None, "symbolic link"
                elif p.suffix.lower() not in IMAGE_EXT:
                    yield label, None, "not a photo"
                elif p.stat().st_size > MAX_FILE:
                    yield label, None, "file is unreasonably large"
                else:
                    yield label, p.read_bytes, None
    elif (display or path.name).lower().endswith(".zip"):
        with zipfile.ZipFile(path) as z:
            for info in z.infolist():
                if info.is_dir():
                    continue
                reason = unsafe_reason(info)
                if not reason and PurePosixPath(info.filename).suffix.lower() not in IMAGE_EXT:
                    reason = "not a photo"
                yield info.orig_filename, (None if reason else lambda i=info: read_entry(z, i)), reason
            yield None  # lets the caller read its last batch while the archive is still open
    else:
        label = display or path.name
        ok = PurePosixPath(label).suffix.lower() in IMAGE_EXT
        big = path.stat().st_size > MAX_FILE
        yield label, path.read_bytes if ok and not big else None, None if ok and not big else ("not a photo" if not ok else "file is unreasonably large")


def read_entry(z, info):
    with z.open(info) as f:
        data = f.read(MAX_FILE + 1)
    if len(data) > MAX_FILE:
        raise UserError("file is unreasonably large")
    return data


def check_source(con, path, display=None):
    """Validate the container up front so a bad ZIP is refused before anything is written."""
    path = Path(path)
    if not path.exists():
        raise UserError(f"Nothing was found at {path}")
    if path.is_file() and (display or path.name).lower().endswith(".zip"):
        try:
            with zipfile.ZipFile(path) as z:
                infos = z.infolist()
        except (zipfile.BadZipFile, OSError):
            raise UserError("That file is not a readable ZIP archive. It may be incomplete; try downloading it again.") from None
        limit = float(setting(con, "max_unzipped_gb")) * 1024 ** 3
        if len(infos) > MAX_ENTRIES or sum(i.file_size for i in infos) > limit:
            raise UserError("That ZIP expands to more than the safety limit, so nothing was imported.")
        return len([i for i in infos if not i.is_dir()])
    return sum(1 for _ in scan(path, display))


def camera_for(con, source_id, chosen):
    """Explicit choice wins. Otherwise use the camera ID in the filename; unknown IDs get their own camera."""
    if chosen:
        cam = one(con, "SELECT * FROM cameras WHERE id=?", chosen)
        if cam and source_id and not cam["source_id"] and not one(con, "SELECT id FROM cameras WHERE source_id=?", source_id):
            con.execute("UPDATE cameras SET source_id=? WHERE id=?", (source_id, chosen))
        return chosen
    if source_id:
        cam = one(con, "SELECT id FROM cameras WHERE source_id=?", source_id)
        return cam["id"] if cam else insert(con, "cameras", name=unique_camera(con, f"Camera {source_id[-4:]}"), source_id=source_id)
    cams = rows(con, "SELECT id FROM cameras")
    if len(cams) == 1:
        return cams[0]["id"]
    cam = one(con, "SELECT id FROM cameras WHERE name='Unsorted photos'")
    return cam["id"] if cam else insert(con, "cameras", name="Unsorted photos")


def unique_camera(con, name):
    candidate, n = name, 2
    while one(con, "SELECT id FROM cameras WHERE name=?", candidate):
        candidate, n = f"{name} ({n})", n + 1
    return candidate


def store_photo(store, con, data, name, import_id=None, camera_id=None, stamp=None, screening="never"):
    """Preserve one photo. Returns (result, detail, asset_id, capture_id, matched_catalogue, ts)."""
    sha = hashlib.sha256(data).hexdigest()
    old = one(con, "SELECT a.*, c.ts FROM assets a JOIN captures c ON c.id=a.capture_id WHERE a.sha256=?", sha)
    if old:
        if not (store.root / old["rel_path"]).exists():
            write_original(store, old["rel_path"], data)
        return "duplicate", f"identical to {old['original_name']}", old["id"], old["capture_id"], False, old["ts"]
    info = imaging.inspect(data)
    ext = info["ext"] if info["ext"] != ".bin" else PurePosixPath(name).suffix.lower()
    rel = f"originals/{sha[:2]}/{sha}{ext}"
    write_original(store, rel, data)
    if info["image"]:
        imaging.thumbnail(store, {"sha256": sha}, 480, info["image"])  # already decoded, so review scrolls smoothly at once
    source_id, ts, raw, source = parse_name(name)
    if stamp:
        ts, raw, source = stamp["ts"], stamp["raw"], stamp["source"]
    elif not ts and info["taken"]:
        try:
            ts, raw, source = datetime.strptime(str(info["taken"]).strip("\0 "), "%Y:%m:%d %H:%M:%S").isoformat(), str(info["taken"]), "EXIF"
        except ValueError:
            pass
    expected = one(con, "SELECT * FROM captures WHERE expected_sha256=?", sha)
    if expected:
        cid, ts = expected["id"], expected["ts"]
    else:
        cam = camera_for(con, source_id, camera_id)
        cid = insert(con, "captures", camera_id=cam, ts=ts, ts_raw=raw, ts_source=source, screening=screening)
        if ts:
            for near in rows(con, "SELECT id, ts FROM captures WHERE camera_id=? AND id<>? AND version_of IS NULL AND ts BETWEEN ? AND ?",
                             cam, cid, shift(ts, -1), shift(ts, 1)):
                gap = "the same second" if near["ts"] == ts else "one second apart"
                insert(con, "version_links", capture_a=near["id"], capture_b=cid,
                       rationale=f"Same camera, {gap}, but different file contents. Possibly two resolutions of one photo.")
    asset = insert(con, "assets", sha256=sha, rel_path=rel, original_name=PurePosixPath(name.replace("\\", "/")).name, source_path=name,
                   media_type=info["media_type"], bytes=len(data), width=info["width"], height=info["height"], decode_status=info["status"],
                   light=info["light"], signature=info["signature"], capture_id=cid, import_id=import_id)
    result = "imported" if info["status"] == "ok" else "damaged"
    return result, info["error"] if result == "damaged" else "", asset, cid, bool(expected), ts


def write_original(store, rel, data):
    path = store.root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{threading.get_ident()}.tmp")
    with open(tmp, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


class Stopped(Exception):
    """A person removed this import from the queue while it was running."""


def folder_for(store, sources):
    """The app's own copy of uploaded files, or None when the source is the person's own folder or ZIP."""
    first = sources[0][0] if sources else ""
    return store.root / "inbox" / first.split("/")[1] if first.startswith("inbox/job-") else None


def add(store, con, label, sources, camera_id=None):
    """Put one import in the queue. `sources` is a list of (path, display name). Refuses a bad ZIP straight away."""
    total = sum(check_source(con, p, d) for p, d in sources)
    if not total:
        raise UserError("No files were found in that selection.")
    kept = [[Path(p).relative_to(store.root).as_posix() if store.root in Path(p).parents else str(p), d] for p, d in sources]
    return insert(con, "imports", source_name=label, camera_id=camera_id, status="queued", started_at=now(), total=total, sources=json.dumps(kept))


def retry(store, con, pk):
    """Queue a stopped import again. Files that could not be read get another chance; finished ones are not repeated."""
    job = one(con, "SELECT * FROM imports WHERE id=?", pk)
    if not job or job["status"] != "failed" or not job["sources"]:
        raise UserError("That import can't be continued. Add the file again; photos you already have will be skipped.")
    again = con.execute("DELETE FROM import_items WHERE import_id=? AND result='rejected' AND detail LIKE 'could not be read%'", (pk,)).rowcount
    con.execute("UPDATE imports SET status='queued', message='', completed_at=NULL, attempts=0, processed=processed-?, rejected=rejected-? WHERE id=?", (again, again, pk))


def remove(store, con, pk):
    """Take an import out of the queue. Photos it already brought in stay."""
    job = one(con, "SELECT * FROM imports WHERE id=?", pk)
    if not job or job["status"] not in ("queued", "running", "failed"):
        raise UserError("That import has already finished.")
    con.execute("UPDATE imports SET status='cancelled', completed_at=?, message='Removed from the queue.', sources='' WHERE id=?", (now(), pk))
    box = folder_for(store, json.loads(job["sources"] or "[]"))
    if box and job["status"] != "running":  # a running import tidies up after itself
        shutil.rmtree(box, ignore_errors=True)


class Queue:
    """Runs imports one after another. The queue lives in the database, so it survives closing the app."""

    def __init__(self, store, done):
        self.store, self.done, self.lock, self.live = store, done, threading.Lock(), False

    def recover(self):
        """After a restart: continue unfinished imports and clear out files nobody is waiting for."""
        with self.store.write() as con:
            for job in rows(con, "SELECT * FROM imports WHERE status='running'"):
                if job["sources"] and job["attempts"] < 3:
                    con.execute("UPDATE imports SET status='queued' WHERE id=?", (job["id"],))
                else:
                    con.execute("UPDATE imports SET status='failed', completed_at=?, message=? WHERE id=?", (now(), "The app closed three times at the same point in this import." if job["sources"]
                                else "The app closed during this import. Add the file again; photos you already have will be skipped.", job["id"]))
            used = {folder_for(self.store, json.loads(r["sources"])) for r in rows(con, "SELECT sources FROM imports WHERE sources<>''")}
        for box in (self.store.root / "inbox").iterdir():
            old = time.time() - box.stat().st_mtime > 7 * 86400
            if box.is_dir() and box not in used and (box.name.startswith("job-") or old):
                shutil.rmtree(box, ignore_errors=True)

    def start(self):
        with self.lock:
            if not self.live:
                self.live = True
                threading.Thread(target=self.work, daemon=True).start()

    def work(self):
        while True:
            try:
                with self.lock, self.store.write() as con:  # the lock closes the gap between "nothing left" and stopping
                    job = one(con, "SELECT * FROM imports WHERE status='queued' ORDER BY id LIMIT 1")
                    if not job:
                        self.live = False
                        break
                    con.execute("UPDATE imports SET status='running', attempts=attempts+1 WHERE id=?", (job["id"],))
                run(self.store, job)
            except Exception:  # for example, the database was busy: the job is still queued, so try again shortly
                traceback.print_exc()
                time.sleep(2)
                with self.store.write() as con:
                    con.execute("UPDATE imports SET status=CASE WHEN attempts<3 THEN 'queued' ELSE 'failed' END, message='Something kept interrupting this import. Choose Continue to try again.' WHERE status='running'")
        self.done()


def run(store, job):
    import_id, camera_id = job["id"], job["camera_id"]
    named = json.loads(job["sources"])
    box = folder_for(store, named)
    sources = [(store.root / p if p.startswith("inbox/job-") else Path(p), d) for p, d in named]
    counts = {k: job[k] for k in ("processed", "imported", "duplicate", "damaged", "rejected", "catalogue_matched")}
    dates = [d for d in (job["date_min"], job["date_max"]) if d]

    def save(con, **extra):
        values = {**counts, "date_min": min(dates, default=None), "date_max": max(dates, default=None), **extra}
        con.execute(f"UPDATE imports SET {','.join(k + '=?' for k in values)} WHERE id=?", [*values.values(), import_id])

    finished = False
    try:
        with store.exclusive(), store.connect() as con:
            for p, d in sources:
                check_source(con, p, d)
            note, zips = "", [p for p, d in sources if p.is_file() and (d or str(p)).lower().endswith(".zip")]
            if len(sources) == 1 and zips:
                sha = file_sha(zips[0])
                con.execute("UPDATE imports SET source_sha256=? WHERE id=?", (sha, import_id))
                twin = one(con, "SELECT started_at FROM imports WHERE source_sha256=? AND id<>? AND status='complete' ORDER BY id LIMIT 1", sha, import_id)
                if twin:
                    note = f"You already imported this same file on {datetime.fromisoformat(twin['started_at']):%b %d, %Y}."
            # After an interruption, everything already recorded for this import is passed over.
            before = Counter(r["name"] for r in rows(con, "SELECT name FROM import_items WHERE import_id=?", import_id))
            pending = []

            def flush():
                if not pending:
                    return
                with transaction(con):
                    if one(con, "SELECT status FROM imports WHERE id=?", import_id)["status"] != "running":
                        raise Stopped
                    for name, reader, reason in pending:
                        asset = sha = None
                        if reason:
                            result, detail = "rejected", reason
                        else:
                            try:
                                data = reader()
                            except (zipfile.BadZipFile, UserError, NotImplementedError, RuntimeError, EOFError, zlib.error, OSError) as e:
                                if isinstance(e, OSError) and not all(p.exists() for p, _ in sources):
                                    raise UserError("The drive or folder holding these photos was disconnected") from None
                                result, detail = "rejected", f"could not be read: {str(e)[:150]}"
                            else:
                                sha = hashlib.sha256(data).hexdigest()
                                result, detail, asset, _, matched, ts = store_photo(store, con, data, name, import_id, camera_id)
                                counts["catalogue_matched"] += matched
                                if ts:
                                    dates.append(ts)
                        counts[result] += 1
                        counts["processed"] += 1
                        insert(con, "import_items", import_id=import_id, name=name, sha256=sha, result=result, detail=detail, asset_id=asset)
                    save(con, attempts=0)
                pending.clear()
                store.step_aside()

            for path, display in sources:
                for item in scan(path, display):
                    if item and before[item[0]]:
                        before[item[0]] -= 1
                    elif item:
                        pending.append(item)
                    if not item or len(pending) >= 20:
                        flush()
                flush()
            from .identity import arrived
            from .screening import score_new
            with transaction(con):
                if one(con, "SELECT status FROM imports WHERE id=?", import_id)["status"] != "running":
                    raise Stopped
                score_new(con)
                arrived(con)
                save(con, status="complete", completed_at=now(), message=note, sources="", total=counts["processed"])
        finished = True
    except Stopped:
        finished = True
    except Exception as e:
        if not isinstance(e, UserError):
            traceback.print_exc()
        why = "this computer is out of free space" if isinstance(e, OSError) and e.errno == errno.ENOSPC else str(e).rstrip(".")
        with store.write() as con:
            job = one(con, "SELECT * FROM imports WHERE id=?", import_id)  # what was really saved, not what was in progress
            if job["status"] == "running":
                con.execute("UPDATE imports SET status='failed', completed_at=?, message=? WHERE id=?",
                            (now(), f"Stopped: {why}. The {job['processed']:,} files already done are safe. Choose Continue to pick up from there.", import_id))
            else:
                finished = True
    if finished and box:
        shutil.rmtree(box, ignore_errors=True)
