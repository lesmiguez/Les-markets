"""Weather history for each camera, and how buck visits line up with it.

The weather comes from Open-Meteo's free archive. The only things sent are a place rounded to about a kilometre, a range of dates and
the list of measurements wanted: never a photo, a buck, a camera name or the exact spot. Every hour fetched is kept, so it is asked for once.
Sun and moon are worked out on this computer (sky.py).

Visits are counted, not photos: one buck at one camera, however many pictures. A condition is judged against how many hours the camera
was working in that condition, and against what the time of day alone would predict, because deer move at dusk whatever the weather.
"""
import json
import threading
import traceback
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta

import numpy as np

from . import core, sky
from .db import now, rows, season_of, setting

ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
FIELDS = {"temp": "temperature_2m", "humidity": "relative_humidity_2m", "precip": "precipitation", "wind": "wind_speed_10m", "wind_dir": "wind_direction_10m", "cloud": "cloud_cover", "pressure": "pressure_msl"}
PLACES = 2  # decimal places of a degree sent: about a kilometre
QUIET = 3  # a camera with no photo for longer than this many days is taken to have been off
INHG = 0.02953  # inches of mercury in one hectopascal
AGAIN = 12  # hours before days the archive doesn't have yet are asked for again


class Stop(Exception):
    """Why fetching stopped for now."""


def cell(cam):
    return round(cam["latitude"], PLACES), round(cam["longitude"], PLACES)


def placed(con, camera=None):
    return [c for c in rows(con, "SELECT * FROM cameras WHERE latitude IS NOT NULL AND longitude IS NOT NULL ORDER BY id") if not camera or c["id"] == camera]


def working_days(con, camera_id):
    """The days a camera was working: every day with a photo, and the quiet days between two of them when there are only a few."""
    days = [date.fromisoformat(r["d"]) for r in rows(con, "SELECT DISTINCT substr(ts,1,10) d FROM captures WHERE camera_id=? AND ts IS NOT NULL AND version_of IS NULL ORDER BY 1", camera_id)]
    out = []
    for a, b in zip(days, days[1:] + days[-1:]):
        out.append(a)
        if 1 < (b - a).days <= QUIET + 1:
            out += [a + timedelta(days=k) for k in range(1, (b - a).days)]
    return out


def missing(con, cam):
    """Runs of days this camera was working that have no weather yet, as (first, last)."""
    lat, lon = cell(cam)
    have = {r["d"] for r in rows(con, "SELECT substr(hour,1,10) d FROM weather WHERE lat=? AND lon=? GROUP BY 1 HAVING COUNT(*)>=23", lat, lon)}
    need, runs = [d for d in working_days(con, cam["id"]) if d.isoformat() not in have and d < date.today()], []
    for d in need:
        if runs and (d - runs[-1][1]).days <= 14 and (d - runs[-1][0]).days < 360:  # a few days already held in between cost nothing to ask for again
            runs[-1][1] = d
        else:
            runs.append([d, d])
    return runs


def fetch(lat, lon, first, last):
    """One request. Returns (time zone name, [(hour, temp, humidity, precip, wind, wind_dir, cloud, pressure)])."""
    query = urllib.parse.urlencode({"latitude": f"{lat:.{PLACES}f}", "longitude": f"{lon:.{PLACES}f}", "start_date": first.isoformat(), "end_date": last.isoformat(), "hourly": ",".join(FIELDS.values()),
                                    "timezone": "auto", "temperature_unit": "fahrenheit", "wind_speed_unit": "mph", "precipitation_unit": "inch"})
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{ARCHIVE}?{query}", headers={"User-Agent": "weather-history-client"}), timeout=60) as r:
            d = json.load(r)
    except urllib.error.HTTPError as e:
        if e.code == 429:
            raise Stop("Open-Meteo has had its fill of requests for now. The rest will be fetched later.") from None
        raise Stop(f"Open-Meteo answered with an error ({e.code}). It will be tried again later.") from None
    except (OSError, ValueError):
        raise Stop("No connection to Open-Meteo. Weather will be fetched when there is one.") from None
    h = d["hourly"]
    table = [(t[:13], *(h[f][i] for f in FIELDS.values())) for i, t in enumerate(h["time"])]
    return d.get("timezone") or "", [r for r in table if r[1] is not None and r[7] is not None]


class Keeper:
    """Fetches what is missing in the background. Safe to start at any time; it does nothing unless weather is switched on."""

    def __init__(self, store, fetch_=None):
        self.store, self.fetch, self.lock = store, fetch_ or fetch, threading.Lock()
        self.state, self.message, self.thread = "idle", "", None

    def start(self):
        if not (self.thread and self.thread.is_alive()):
            self.thread = threading.Thread(target=self.run, daemon=True)
            self.thread.start()

    def run(self, force=False):
        """Returns how many days of weather were added."""
        if not self.lock.acquire(blocking=False):
            return 0
        added = 0
        try:
            self.message = ""
            with self.store.connect() as con:
                if setting(con, "weather") != "1":
                    return 0
                jobs = [(c, a, b) for c in placed(con) for a, b in missing(con, c)]
                last = setting(con, "weather_checked")
            if not force and last and jobs and all(b >= date.today() - timedelta(days=10) for _, _, b in jobs) and datetime.fromisoformat(last) > datetime.now() - timedelta(hours=AGAIN):
                return 0  # only the last few days are missing, and the archive was asked about them a little while ago
            for cam, first, final in jobs:
                self.state = "fetching"
                lat, lon = cell(cam)
                zone, table = self.fetch(lat, lon, first, final)
                with self.store.write() as con:
                    con.executemany("INSERT OR REPLACE INTO weather (lat, lon, hour, temp, humidity, precip, wind, wind_dir, cloud, pressure) VALUES (?,?,?,?,?,?,?,?,?,?)", [(lat, lon, *r) for r in table])
                    if zone and not cam["timezone"]:
                        con.execute("UPDATE cameras SET timezone=? WHERE id=?", (zone, cam["id"]))
                added += len({r[0][:10] for r in table})
            with self.store.write() as con:
                con.execute("UPDATE settings SET value=? WHERE key='weather_checked'", (now(),))
        except Stop as e:
            self.message = str(e)
        except Exception as e:  # noqa: BLE001 - weather is an extra; nothing else may stop because of it
            traceback.print_exc()
            self.message = f"Weather couldn't be fetched: {e}"
        finally:
            self.state = "idle"
            self.lock.release()
        return added


def status(con, keeper):
    cams = rows(con, "SELECT id, name, latitude, longitude, timezone FROM cameras ORDER BY name")
    out = {"on": setting(con, "weather") == "1", "state": keeper.state, "message": keeper.message, "cameras": cams, "days": 0, "waiting": 0}
    for c in placed(con):
        out["waiting"] += sum((b - a).days + 1 for a, b in missing(con, c))
        out["days"] += con.execute("SELECT COUNT(DISTINCT substr(hour,1,10)) FROM weather WHERE lat=? AND lon=?", cell(c)).fetchone()[0]
    return out


# ---------- one moment ----------

def hours(con, cam, days):
    """Every hour of the given days that has weather, as columns. Pressure changes look back 3 and 24 hours."""
    lat, lon = cell(cam)
    if not days:
        return None
    first, last = (min(days) - timedelta(days=1)).isoformat(), (max(days) + timedelta(days=1)).isoformat()
    by = {r["hour"]: r for r in rows(con, "SELECT * FROM weather WHERE lat=? AND lon=? AND hour>=? AND hour<=?", lat, lon, first, last + "T23")}
    keep, when, back = [], [], lambda t, n: by.get((t - timedelta(hours=n)).strftime("%Y-%m-%dT%H"))
    for d in days:
        off = sky.offset(cam["timezone"], datetime(d.year, d.month, d.day, 12))
        for h in range(24):
            t = datetime(d.year, d.month, d.day, h)
            r = by.get(t.strftime("%Y-%m-%dT%H"))
            if r:
                a, b = back(t, 3), back(t, 24)
                keep.append((r["hour"], h, r["temp"], r["humidity"], r["precip"], r["wind"], r["wind_dir"], r["cloud"], r["pressure"] * INHG,
                             (r["pressure"] - a["pressure"]) * INHG if a else np.nan, (r["pressure"] - b["pressure"]) * INHG if b else np.nan))
                when.append(t - timedelta(hours=off) + timedelta(minutes=30))
    if not keep:
        return None
    cols = dict(zip(("hour", "hod", "temp", "humidity", "precip", "wind", "wind_dir", "cloud", "pressure", "d3", "d24"), zip(*keep)))
    out = {k: np.array(v, float) if k != "hour" else list(v) for k, v in cols.items()}
    out["sun"], out["moon"], out["lit"], out["cycle"] = sky.look(cam["latitude"], cam["longitude"], when)
    return out


def at(con, camera_id, ts):
    """The conditions at one sighting, in plain numbers, or None when the camera has no place yet."""
    cam = next(iter(placed(con, camera_id)), None)
    if not cam or not ts:
        return None
    t = datetime.fromisoformat(ts)
    out = {**sky.day(cam["latitude"], cam["longitude"], t.date(), sky.offset(cam["timezone"], t)), "weather": None}
    h = hours(con, cam, [t.date()])
    if h and ts[:13] in h["hour"]:
        i = h["hour"].index(ts[:13])
        num = lambda k, n=0: None if np.isnan(h[k][i]) else round(float(h[k][i]), n)
        out["weather"] = {"temp": num("temp"), "humidity": num("humidity"), "precip": num("precip", 2), "wind": num("wind"), "wind_from": compass(h["wind_dir"][i]), "cloud": num("cloud"),
                          "pressure": num("pressure", 2), "d3": num("d3", 2), "d24": num("d24", 2)}
        out["moon_up"] = bool(h["moon"][i] > 0)
    return out


def compass(degrees):
    return ("N", "NE", "E", "SE", "S", "SW", "W", "NW")[int(((degrees + 22.5) % 360) // 45)]


# ---------- patterns ----------

def bands(edges, names):
    return lambda v: np.where(np.isnan(v), -1, np.digitize(v, edges)), names


FACTORS = [
    ("temp", "Temperature", "temp", *bands([32, 45, 60, 75], ["Below 32°F", "32 to 44°F", "45 to 59°F", "60 to 74°F", "75°F and above"]), True),
    ("d3", "Pressure over the last 3 hours", "d3", *bands([-.06, -.02, .02, .06], ["Falling fast", "Falling", "Steady", "Rising", "Rising fast"]), True),
    ("d24", "Pressure over the last 24 hours", "d24", *bands([-.15, -.05, .05, .15], ["Down more than 0.15 in", "Down 0.05 to 0.15 in", "Within 0.05 in", "Up 0.05 to 0.15 in", "Up more than 0.15 in"]), True),
    ("pressure", "Barometric pressure", "pressure", *bands([29.8, 30.0, 30.2, 30.4], ["Below 29.80 in", "29.80 to 29.99 in", "30.00 to 30.19 in", "30.20 to 30.39 in", "30.40 in and above"]), True),
    ("wind", "Wind speed", "wind", *bands([3, 8, 15], ["Calm, under 3 mph", "3 to 7 mph", "8 to 14 mph", "15 mph and above"]), True),
    ("dir", "Wind from", "dir", lambda v: v, ["North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest"], True),
    ("precip", "Rain and snow", "precip", *bands([.005, .05], ["Dry", "Light", "Steady or heavy"]), True),
    ("cloud", "Cloud cover", "cloud", *bands([25, 75], ["Clear", "Partly cloudy", "Overcast"]), True),
    ("humidity", "Humidity", "humidity", *bands([50, 70, 90], ["Below 50%", "50 to 69%", "70 to 89%", "90% and above"]), True),
    ("phase", "Moon phase", "phase", lambda v: v, list(sky.PHASES), True),
    ("up", "Moon in the sky", "up", lambda v: v, ["Moon down", "Moon up"], True),
    ("light", "Light", "light", lambda v: v, ["Dark", "Dawn and dusk", "Daylight"], False),  # nearly the same thing as the time of day, so it is shown as it is
]


def patterns(con, camera=None, buck=None, season=None, who="all"):
    """How often bucks came in each kind of weather, against how often the camera was working in it."""
    cams, m = placed(con, camera), core.month(con)
    every = rows(con, "SELECT id, name FROM cameras ORDER BY name")
    out = {"unplaced": [c["name"] for c in every if (not camera or c["id"] == camera) and c["id"] not in {x["id"] for x in cams}], "factors": [], "hours": 0, "working": 0, "visits": 0, "left_out": 0}
    if not cams:
        return out
    visits = [v for v in core.activity(con, camera, buck)["visits"] if (season is None or v["season"] == season) and (who != "confirmed" or v["state"] == "confirmed")]
    kind = lambda v: 0 if v["state"] == "confirmed" else 1 if v["ai"] else 2
    names, parts, seen = {c["name"]: c["id"] for c in cams}, [], []
    for cam in cams:
        days = [d for d in working_days(con, cam["id"]) if season is None or season_of(d.isoformat(), m) == season]
        out["working"] += len(days) * 24
        h = hours(con, cam, days)
        if not h:
            continue
        h["dir"] = np.where(h["wind"] < 3, -1, ((h["wind_dir"] + 22.5) % 360) // 45)
        h["phase"], h["up"], h["light"] = ((h["cycle"] + 22.5) % 360) // 45, (h["moon"] > 0).astype(float), np.digitize(h["sun"], [-6, 0]).astype(float)
        where = {hour: i + sum(len(p["hour"]) for p in parts) for i, hour in enumerate(h["hour"])}
        h["day"] = np.unique([f"{cam['id']} {x[:10]}" for x in h["hour"]], return_inverse=True)[1] + sum(int(p["day"].max()) + 1 for p in parts)
        parts.append(h)
        seen += [(where[v["at"][:13]], kind(v)) for v in visits if names.get(v["camera"]) == cam["id"] and v["at"][:13] in where]
    out["left_out"] = len(visits) - len(seen)
    if not parts:
        return out
    H = {k: np.concatenate([p[k] for p in parts]) for k in parts[0] if k != "hour"}
    n = len(H["hod"])
    got = np.zeros((n, 3))
    for i, k in seen:
        got[i, k] += 1
    hod = H["hod"].astype(int)
    usual = np.bincount(hod, got.sum(1), 24) / np.maximum(1, np.bincount(hod, minlength=24))  # visits an hour, for each hour of the day
    plain = got.sum() / n
    # Deer that come one night tend to come the next, so visits bunch up by day more than chance alone would have them. The bunching widens what counts as chance.
    daily = np.bincount(H["day"].astype(int), got.sum(1))
    bunch = max(1.0, float(daily.var() / daily.mean())) if daily.sum() else 1.0
    out.update(hours=n, visits=int(got.sum()), confirmed=int(got[:, 0].sum()), ai=int(got[:, 1].sum()), probable=int(got[:, 2].sum()), rate=round(plain * 100, 2),
               first=min(p["hour"][0] for p in parts)[:10], last=max(p["hour"][-1] for p in parts)[:10])
    for key, title, col, sort, labels, by_hour in FACTORS:
        which, bins = sort(H[col]).astype(int), []
        for b, label in enumerate(labels):
            on = which == b
            hrs, c = int(on.sum()), got[on].sum(0)
            obs, exp = float(c.sum()), float(usual[hod[on]].sum() if by_hour else plain * hrs)
            # "more" or "less" only when the gap is larger than chance alone makes it about nineteen times in twenty
            days, far = len(np.unique(H["day"][on])), 2 * (bunch * exp) ** .5
            tell = "none" if not hrs else "few" if exp < 5 or days < 5 else "more" if obs - exp > far else "less" if exp - obs > far else "usual"
            bins.append({"label": label, "hours": hrs, "days": days, "confirmed": int(c[0]), "ai": int(c[1]), "probable": int(c[2]), "rate": round(obs / hrs * 100, 2) if hrs else None,
                         "expected": round(exp, 1), "index": round(obs / exp, 2) if exp >= 1 else None, "tell": tell})
        out["factors"].append({"key": key, "title": title, "by_hour": by_hour, "bins": bins})
    return out
