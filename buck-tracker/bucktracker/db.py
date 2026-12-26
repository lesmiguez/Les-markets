"""SQLite storage: schema migrations, connections, and audited (undoable) edits."""
import contextlib
import hashlib
import json
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path

MIGRATIONS = [
    """
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE cameras (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, location TEXT NOT NULL DEFAULT '',
        source_id TEXT, timezone TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX ix_camera_source ON cameras(source_id) WHERE source_id IS NOT NULL;
    CREATE TABLE imports (
        id INTEGER PRIMARY KEY, source_name TEXT NOT NULL, source_sha256 TEXT, camera_id INTEGER REFERENCES cameras(id),
        status TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT, total INTEGER NOT NULL DEFAULT 0,
        processed INTEGER NOT NULL DEFAULT 0, imported INTEGER NOT NULL DEFAULT 0, duplicate INTEGER NOT NULL DEFAULT 0,
        damaged INTEGER NOT NULL DEFAULT 0, rejected INTEGER NOT NULL DEFAULT 0, catalogue_matched INTEGER NOT NULL DEFAULT 0,
        date_min TEXT, date_max TEXT, message TEXT NOT NULL DEFAULT '');
    CREATE TABLE captures (
        id INTEGER PRIMARY KEY, camera_id INTEGER NOT NULL REFERENCES cameras(id),
        ts TEXT, ts_raw TEXT, ts_source TEXT NOT NULL DEFAULT 'unknown', ts_original TEXT,
        batch_id TEXT, batch_frame_id INTEGER, expected_sha256 TEXT UNIQUE, expected_name TEXT,
        screening TEXT NOT NULL DEFAULT 'never' CHECK (screening IN ('never','prior_unlabelled','prior_evidence')),
        triage TEXT CHECK (triage IN ('empty','non_deer','antlerless','buck','unclear')),
        triaged_at TEXT, version_of INTEGER REFERENCES captures(id),
        temperature_f REAL, moon TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
        scene_change REAL);
    CREATE INDEX ix_capture_camera_ts ON captures(camera_id, ts);
    CREATE INDEX ix_capture_ts ON captures(ts);
    CREATE INDEX ix_capture_triage ON captures(triage, screening);
    CREATE INDEX ix_capture_version ON captures(version_of);
    CREATE TABLE assets (
        id INTEGER PRIMARY KEY, sha256 TEXT NOT NULL UNIQUE, rel_path TEXT NOT NULL, original_name TEXT NOT NULL,
        source_path TEXT NOT NULL DEFAULT '', media_type TEXT NOT NULL, bytes INTEGER NOT NULL, width INTEGER, height INTEGER,
        decode_status TEXT NOT NULL CHECK (decode_status IN ('ok','truncated','unreadable')),
        light TEXT NOT NULL DEFAULT 'unknown' CHECK (light IN ('colour','infrared','unknown')),
        signature BLOB, capture_id INTEGER NOT NULL REFERENCES captures(id), import_id INTEGER REFERENCES imports(id));
    CREATE INDEX ix_asset_capture ON assets(capture_id);
    CREATE TABLE import_items (
        id INTEGER PRIMARY KEY, import_id INTEGER NOT NULL REFERENCES imports(id), name TEXT NOT NULL, sha256 TEXT,
        result TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', asset_id INTEGER REFERENCES assets(id));
    CREATE INDEX ix_item_import ON import_items(import_id);
    CREATE TABLE bucks (
        id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#97aa62',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived','merged')),
        merged_into INTEGER REFERENCES bucks(id), identity TEXT NOT NULL DEFAULT 'provisional' CHECK (identity IN ('provisional','confirmed')),
        confidence TEXT NOT NULL DEFAULT 'unrated' CHECK (confidence IN ('unrated','low','moderate','high')),
        traits TEXT NOT NULL DEFAULT '', body_traits TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
        origin TEXT NOT NULL DEFAULT 'human', prior_match TEXT NOT NULL DEFAULT '', prior_cross TEXT NOT NULL DEFAULT '',
        hero_capture_id INTEGER REFERENCES captures(id), created_at TEXT NOT NULL);
    CREATE TABLE encounters (
        id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, camera_id INTEGER NOT NULL REFERENCES cameras(id),
        start_ts TEXT NOT NULL, end_ts TEXT NOT NULL, origin TEXT NOT NULL, prior_confidence TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','merged','dismissed')),
        merged_into INTEGER REFERENCES encounters(id), notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
    CREATE INDEX ix_encounter_time ON encounters(camera_id, start_ts);
    CREATE TABLE encounter_captures (
        id INTEGER PRIMARY KEY, encounter_id INTEGER NOT NULL REFERENCES encounters(id),
        capture_id INTEGER NOT NULL REFERENCES captures(id), is_reference INTEGER NOT NULL DEFAULT 0,
        UNIQUE (encounter_id, capture_id));
    CREATE INDEX ix_ec_capture ON encounter_captures(capture_id);
    CREATE TABLE encounter_bucks (
        id INTEGER PRIMARY KEY, encounter_id INTEGER NOT NULL REFERENCES encounters(id), buck_id INTEGER NOT NULL REFERENCES bucks(id),
        state TEXT NOT NULL CHECK (state IN ('confirmed','probable','rejected')),
        confidence TEXT NOT NULL DEFAULT 'unrated' CHECK (confidence IN ('unrated','low','moderate','high')),
        rationale TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (encounter_id, buck_id));
    CREATE INDEX ix_eb_buck ON encounter_bucks(buck_id);
    CREATE TABLE detections (
        id INTEGER PRIMARY KEY, capture_id INTEGER NOT NULL REFERENCES captures(id), encounter_id INTEGER REFERENCES encounters(id),
        buck_id INTEGER REFERENCES bucks(id),
        state TEXT NOT NULL CHECK (state IN ('confirmed','probable','unassigned')),
        x REAL, y REAL, w REAL, h REAL, points_visible INTEGER, note TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, created_at TEXT NOT NULL,
        CHECK ((buck_id IS NULL) = (state = 'unassigned')));
    CREATE INDEX ix_det_capture ON detections(capture_id);
    CREATE INDEX ix_det_buck ON detections(buck_id);
    CREATE INDEX ix_det_encounter ON detections(encounter_id);
    CREATE TABLE buck_seasons (
        id INTEGER PRIMARY KEY, buck_id INTEGER NOT NULL REFERENCES bucks(id), season INTEGER NOT NULL,
        age_low REAL, age_high REAL, age_basis TEXT NOT NULL DEFAULT 'estimated' CHECK (age_basis IN ('estimated','known')),
        age_baseline INTEGER NOT NULL DEFAULT 0,
        age_confidence TEXT NOT NULL DEFAULT 'unrated' CHECK (age_confidence IN ('unrated','low','moderate','high')),
        points_left INTEGER, points_right INTEGER, points_total INTEGER,
        points_certainty TEXT NOT NULL DEFAULT 'visible_minimum' CHECK (points_certainty IN ('visible_minimum','estimated','counted')),
        uncertain_side TEXT NOT NULL DEFAULT 'none' CHECK (uncertain_side IN ('none','left','right','both')),
        score_low REAL, score_high REAL, score_type TEXT NOT NULL DEFAULT 'rough' CHECK (score_type IN ('rough','measured')),
        score_reason TEXT NOT NULL DEFAULT '', antler_notes TEXT NOT NULL DEFAULT '', body_notes TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        confidence TEXT NOT NULL DEFAULT 'unrated' CHECK (confidence IN ('unrated','low','moderate','high')),
        front_capture_id INTEGER REFERENCES captures(id), side_capture_id INTEGER REFERENCES captures(id), updated_at TEXT NOT NULL,
        UNIQUE (buck_id, season));
    CREATE TABLE match_proposals (
        id INTEGER PRIMARY KEY, encounter_id INTEGER NOT NULL REFERENCES encounters(id), other_encounter_id INTEGER REFERENCES encounters(id),
        buck_id INTEGER REFERENCES bucks(id), state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','accepted','rejected')),
        prior_state TEXT NOT NULL DEFAULT '', rationale TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, decided_at TEXT,
        CHECK ((buck_id IS NULL) <> (other_encounter_id IS NULL)));
    CREATE TABLE version_links (
        id INTEGER PRIMARY KEY, capture_a INTEGER NOT NULL REFERENCES captures(id), capture_b INTEGER NOT NULL REFERENCES captures(id),
        state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','accepted','rejected')), rationale TEXT NOT NULL DEFAULT '',
        decided_at TEXT, UNIQUE (capture_a, capture_b), CHECK (capture_a <> capture_b));
    CREATE TABLE seed_records (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, sha256 TEXT NOT NULL, content TEXT NOT NULL, loaded_at TEXT NOT NULL);
    CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, summary TEXT NOT NULL, buck_id INTEGER, encounter_id INTEGER,
        changes TEXT NOT NULL, undone_by INTEGER REFERENCES audit_log(id));
    """,
    # 2: automatic sorting. These rows are the computer's opinion; people's decisions stay in the tables above.
    """
    CREATE TABLE scans (
        capture_id INTEGER PRIMARY KEY REFERENCES captures(id), asset_id INTEGER NOT NULL REFERENCES assets(id), model TEXT NOT NULL,
        tray TEXT NOT NULL CHECK (tray IN ('buck','possible','deer','other','empty','failed')), seconds REAL, at TEXT NOT NULL);
    CREATE INDEX ix_scan_tray ON scans(tray);
    CREATE TABLE tracks (
        id INTEGER PRIMARY KEY, camera_id INTEGER NOT NULL REFERENCES cameras(id), encounter_id INTEGER REFERENCES encounters(id),
        start_ts TEXT NOT NULL, end_ts TEXT NOT NULL, tier TEXT NOT NULL CHECK (tier IN ('buck','possible')), best_id INTEGER,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','buck','unsure','not_buck')), buck_id INTEGER REFERENCES bucks(id),
        fixed INTEGER NOT NULL DEFAULT 0, decided_at TEXT);
    CREATE INDEX ix_track_status ON tracks(status, tier);
    CREATE INDEX ix_track_encounter ON tracks(encounter_id);
    CREATE TABLE animals (
        id INTEGER PRIMARY KEY, capture_id INTEGER NOT NULL REFERENCES captures(id), track_id INTEGER REFERENCES tracks(id),
        x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, hx REAL, hy REAL, hw REAL, hh REAL,
        det REAL NOT NULL, kind TEXT NOT NULL, buck REAL NOT NULL, size REAL NOT NULL, quality REAL NOT NULL, look BLOB);
    CREATE INDEX ix_animal_capture ON animals(capture_id);
    CREATE INDEX ix_animal_track ON animals(track_id);
    CREATE TABLE verdicts (
        id INTEGER PRIMARY KEY, track_id INTEGER NOT NULL REFERENCES tracks(id), buck_id INTEGER NOT NULL REFERENCES bucks(id),
        same INTEGER NOT NULL, at TEXT NOT NULL, UNIQUE (track_id, buck_id));
    CREATE TABLE downloads (
        id INTEGER PRIMARY KEY, capture_id INTEGER NOT NULL UNIQUE REFERENCES captures(id),
        state TEXT NOT NULL CHECK (state IN ('wanted','requested','skipped')), at TEXT NOT NULL);
    ALTER TABLE match_proposals ADD COLUMN from_buck_id INTEGER REFERENCES bucks(id);
    ALTER TABLE match_proposals ADD COLUMN captures TEXT;
    ALTER TABLE match_proposals ADD COLUMN pairs TEXT;
    """,
    # Import queue: where each waiting job's files are, and how often it was started without getting anywhere.
    """
    ALTER TABLE imports ADD COLUMN sources TEXT NOT NULL DEFAULT '';
    ALTER TABLE imports ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
    """,
    # Deer a person skipped stay on a list, and a person can correct which way a deer is facing.
    """
    ALTER TABLE tracks ADD COLUMN skipped_at TEXT;
    ALTER TABLE detections ADD COLUMN skipped_at TEXT;
    ALTER TABLE animals ADD COLUMN view TEXT CHECK (view IN ('f','s','b','x'));
    """,
    # The antler pieces each deer is compared by.
    """
    ALTER TABLE animals ADD COLUMN detail BLOB;
    CREATE TABLE apart (
        id INTEGER PRIMARY KEY, track_id INTEGER NOT NULL REFERENCES tracks(id), other_id INTEGER NOT NULL REFERENCES tracks(id), at TEXT NOT NULL, UNIQUE (track_id, other_id));
    """,
    # Filing by itself: a wider look at the antlers, their traced lines, and visits a person took back from the app.
    """
    ALTER TABLE animals ADD COLUMN wide BLOB;
    ALTER TABLE animals ADD COLUMN lines BLOB;
    CREATE TABLE held (id INTEGER PRIMARY KEY, track_id INTEGER NOT NULL UNIQUE REFERENCES tracks(id), at TEXT NOT NULL);
    """,
    # Enhanced recognition: every answer to a comparison is kept, so the same photographs are never sent or paid for twice.
    """
    CREATE TABLE comparisons (
        id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, left TEXT NOT NULL, right TEXT NOT NULL, model TEXT NOT NULL,
        verdict TEXT NOT NULL, p_same INTEGER NOT NULL, detail TEXT NOT NULL DEFAULT '', supporting TEXT NOT NULL DEFAULT '', conflicting TEXT NOT NULL DEFAULT '',
        input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0, at TEXT NOT NULL);
    """,
    # Weather history: where each camera is, and every hour of weather already fetched for that place (rounded to about a kilometre).
    """
    ALTER TABLE cameras ADD COLUMN latitude REAL;
    ALTER TABLE cameras ADD COLUMN longitude REAL;
    CREATE TABLE weather (
        id INTEGER PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL, hour TEXT NOT NULL, temp REAL, humidity REAL, precip REAL, wind REAL, wind_dir REAL, cloud REAL, pressure REAL,
        UNIQUE (lat, lon, hour));
    """,
]

DEFAULTS = {"season_start_month": "7", "encounter_gap_minutes": "15", "next_buck_number": "1", "next_encounter_number": "1",
            "backup_folder": "", "max_unzipped_gb": "12", "sensitivity": "cautious", "scan_paused": "0", "next_track": "1", "last_upgrade": "",
            "auto_file": "1", "next_new_buck": "1", "accuracy": "", "screened": "", "enhanced": "0", "enhanced_limit": "10", "weather": "0", "weather_checked": ""}


class UserError(Exception):
    """A problem the person can understand and act on."""


def now():
    return datetime.now().replace(microsecond=0).isoformat()


class Store:
    """Owns the data folder. Every path saved in the database is relative to it."""

    def __init__(self, root):
        self.root = Path(root).resolve()
        for d in ("originals", "cache/thumbs", "backups", "tmp"):
            (self.root / d).mkdir(parents=True, exist_ok=True)
        self.path = self.root / "bucktracker.sqlite3"
        self.maintenance = threading.RLock()  # serialises import, backup, restore and sorting
        self.waiting, self.writers, self.counter = 0, 0, threading.Lock()
        self.upgraded = upgrade(self)

    def open(self):
        con = sqlite3.connect(self.path, timeout=30, isolation_level=None)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys=ON")
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("PRAGMA synchronous=FULL")
        return con

    @contextmanager
    def connect(self):
        con = self.open()
        try:
            yield con
        finally:
            con.close()

    @contextmanager
    def exclusive(self):
        """Take the photo store for an import or backup. Sorting sees `waiting` and steps aside after its current photo."""
        with self.counter:
            self.waiting += 1
        try:
            self.maintenance.acquire()
        finally:
            with self.counter:
                self.waiting -= 1
        try:
            yield
        finally:
            self.maintenance.release()

    @contextmanager
    def write(self):
        with self.counter:
            self.writers += 1
        try:
            with self.connect() as con, transaction(con):
                yield con
        finally:
            with self.counter:
                self.writers -= 1

    def step_aside(self):
        """Called by long jobs between batches: let a person's decision be saved first."""
        end = time.monotonic() + 5
        while self.writers and time.monotonic() < end:
            time.sleep(0.02)


@contextmanager
def transaction(con):
    con.execute("BEGIN IMMEDIATE")
    try:
        yield con
    except BaseException:
        con.execute("ROLLBACK")
        raise
    con.execute("COMMIT")


KEPT = ("cameras", "captures", "assets", "bucks", "buck_seasons", "encounters", "encounter_captures", "encounter_bucks", "detections", "match_proposals", "version_links",
        "tracks", "animals", "verdicts", "apart", "held", "downloads", "audit_log")


def fingerprint(con, columns=None):
    """One checksum per table over every value in it, so an upgrade can prove it changed nothing."""
    out, columns = {}, columns or {}
    for t in columns or KEPT:  # tables added by an upgrade have nothing to compare
        cols = columns.get(t) or [r[1] for r in con.execute(f"PRAGMA table_info({t})")]
        if cols:
            digest = hashlib.sha256()
            for r in con.execute(f"SELECT {','.join(cols)} FROM {t} ORDER BY id"):
                digest.update(repr(tuple(r)).encode())
            out[t] = (cols, digest.hexdigest())
    return out


def upgrade(store):
    """Bring older data up to date. A copy is saved first, and every existing value is compared afterwards."""
    with store.connect() as con:
        version = con.execute("PRAGMA user_version").fetchone()[0]
        if not 0 < version < len(MIGRATIONS):
            migrate(con)
            return None
        before = fingerprint(con)
        safety = store.root / "backups" / f"before-upgrade-{datetime.now():%Y%m%d-%H%M%S}.sqlite3"
        copy = sqlite3.connect(safety)
        try:
            con.backup(copy)
            copy.execute("PRAGMA journal_mode=DELETE")
            if copy.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or fingerprint(copy) != before:
                raise UserError("Nothing was changed. The safety copy made before upgrading didn't match your data, so the upgrade stopped.")
        finally:
            copy.close()
        migrate(con)
        if fingerprint(con, {t: cols for t, (cols, _) in before.items()}) != before:
            with contextlib.closing(sqlite3.connect(safety)) as old:
                old.backup(con)
            raise UserError("The upgrade didn't keep everything exactly as it was, so it was cancelled and your data was put back. Keep using the earlier version for now.")
        con.execute("UPDATE settings SET value=? WHERE key='last_upgrade'", (safety.name,))
        return safety.name


def migrate(con):
    version = con.execute("PRAGMA user_version").fetchone()[0]
    if version > len(MIGRATIONS):
        raise UserError("This data was created by a newer version of Buck Tracker. Please update the application first.")
    for number in range(version, len(MIGRATIONS)):
        with transaction(con):
            for statement in MIGRATIONS[number].split(";\n"):
                if statement.strip():
                    con.execute(statement)
            con.execute(f"PRAGMA user_version={number + 1}")
    for key, value in DEFAULTS.items():
        con.execute("INSERT OR IGNORE INTO settings VALUES (?,?)", (key, value))


def rows(con, sql, *args):
    return [dict(r) for r in con.execute(sql, args)]


def one(con, sql, *args):
    r = con.execute(sql, args).fetchone()
    return dict(r) if r else None


def get(con, table, pk, label=None):
    r = one(con, f"SELECT * FROM {table} WHERE id=?", pk)
    if not r:
        raise UserError(f"That {label or table.rstrip('s')} no longer exists.")
    return r


def setting(con, key):
    return con.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()[0]


def next_number(con, key):
    n = int(setting(con, key))
    con.execute("UPDATE settings SET value=? WHERE key=?", (str(n + 1), key))
    return n


def insert(con, table, **values):
    cols = ",".join(values)
    marks = ",".join("?" * len(values))
    return con.execute(f"INSERT INTO {table} ({cols}) VALUES ({marks})", list(values.values())).lastrowid


class Op:
    """One user action. Records every touched cell so the action can be reviewed and undone."""

    def __init__(self, con, action, summary, buck_id=None, encounter_id=None):
        self.con, self.action, self.summary = con, action, summary
        self.buck_id, self.encounter_id, self.changes = buck_id, encounter_id, []

    def __enter__(self):
        return self

    def __exit__(self, kind, *_):
        if kind is None and self.changes:
            self.id = insert(self.con, "audit_log", at=now(), action=self.action, summary=self.summary, buck_id=self.buck_id,
                             encounter_id=self.encounter_id, changes=json.dumps(self.changes))

    def insert(self, table, **values):
        pk = insert(self.con, table, **values)
        self.changes.append({"table": table, "id": pk, "before": None, "after": one(self.con, f"SELECT * FROM {table} WHERE id=?", pk)})
        return pk

    def update(self, table, pk, **values):
        before = get(self.con, table, pk)
        changed = {k: v for k, v in values.items() if before[k] != v}
        if not changed:
            return
        self.con.execute(f"UPDATE {table} SET {','.join(k + '=?' for k in changed)} WHERE id=?", [*changed.values(), pk])
        after = get(self.con, table, pk)
        self.changes.append({"table": table, "id": pk, "before": {k: before[k] for k in changed}, "after": {k: after[k] for k in changed}})

    def delete(self, table, pk):
        before = get(self.con, table, pk)
        self.con.execute(f"DELETE FROM {table} WHERE id=?", (pk,))
        self.changes.append({"table": table, "id": pk, "before": before, "after": None})


def undo(con, audit_id):
    """Reverse one recorded action. Refuses, changing nothing, if later edits touched the same values."""
    entry = get(con, "audit_log", audit_id, "history entry")
    if entry["undone_by"]:
        raise UserError("That action has already been undone.")
    clash = UserError("Later changes build on this action, so it can't be undone on its own. Undo the newer changes first.")
    try:
        with Op(con, "undo", f"Undid: {entry['summary']}", entry["buck_id"], entry["encounter_id"]) as op:
            for c in reversed(json.loads(entry["changes"])):
                current = one(con, f"SELECT * FROM {c['table']} WHERE id=?", c["id"])
                if c["after"] is None:
                    if current:
                        raise clash
                    op.insert(c["table"], **c["before"])
                    continue
                if not current or any(current[k] != v for k, v in c["after"].items()):
                    raise clash
                if c["before"] is None:
                    op.delete(c["table"], c["id"])
                else:
                    op.update(c["table"], c["id"], **c["before"])
    except sqlite3.IntegrityError:
        raise clash from None
    con.execute("UPDATE audit_log SET undone_by=? WHERE id=?", (op.id, audit_id))


def season_of(ts, start_month):
    """2025-01-01 belongs to season 2024 (shown as 2024–25) when seasons start in July."""
    year, month = int(ts[:4]), int(ts[5:7])
    return year if month >= start_month else year - 1


def season_label(season):
    return f"{season}–{(season + 1) % 100:02d}"


def minutes_between(a, b):
    return abs((datetime.fromisoformat(b) - datetime.fromisoformat(a)).total_seconds()) / 60


def shift(ts, seconds):
    return (datetime.fromisoformat(ts) + timedelta(seconds=seconds)).isoformat()


def track_id(con):
    """A sighting number that has never been used, so an answer given on an old screen can't land on a different deer."""
    n = max(int(setting(con, "next_track")), (con.execute("SELECT MAX(id) FROM tracks").fetchone()[0] or 0) + 1)
    con.execute("UPDATE settings SET value=? WHERE key='next_track'", (str(n + 1),))
    return n
