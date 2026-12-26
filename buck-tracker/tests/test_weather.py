"""Weather history and movement patterns: what is sent, what is kept, and how visits are counted against conditions."""
import io
import json
import urllib.parse
from datetime import date, datetime, timedelta

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("onnxruntime")
from test_catalog import ids, say  # noqa: E402
from test_filing import camp  # noqa: E402,F401
from test_sorting import make  # noqa: E402,F401

from bucktracker import db, sky, weather  # noqa: E402

PLACE = {"latitude": 38.57314, "longitude": -92.17352}


class Archive:
    """Stands in for Open-Meteo: steady weather, with pressure falling through each afternoon."""

    def __init__(self, fail=None):
        self.asked, self.fail = [], fail

    def __call__(self, lat, lon, first, last):
        if self.fail:
            raise self.fail
        self.asked.append((lat, lon, first, last))
        out, d = [], first
        while d <= last:
            out += [(f"{d}T{h:02d}", 40 + h, 60, 0.0 if h < 20 else 0.1, 5, 180, 50, 1015 - (h - 12) * 1.5 if h >= 12 else 1015) for h in range(24)]
            d += timedelta(days=1)
        return "America/Chicago", out


def setup(c, archive, on=True):
    c.app.keeper.fetch = archive
    cam = c.get("state")["cameras"][0]["id"]
    c.post("weather", {"cameras": [{"id": cam, **PLACE}], "on": on})
    c.app.keeper.thread and c.app.keeper.thread.join()
    c.app.keeper.run()
    return cam


def test_nothing_is_fetched_until_it_is_switched_on_and_a_camera_has_a_place(camp):
    a = Archive()
    camp.app.keeper.fetch = a
    assert not camp.get("weather")["on"] and camp.app.keeper.run() == 0
    camp.post("weather", {"on": True})
    camp.app.keeper.run()
    assert not a.asked and camp.get("patterns")["unplaced"] and not camp.get("patterns")["factors"]
    setup(camp, a, on=False)
    assert not a.asked
    assert "numbers" in camp.post("weather", {"cameras": [{"id": 1, "latitude": "here", "longitude": 3}]}, 400)["error"]
    assert "both" in camp.post("weather", {"cameras": [{"id": 1, "latitude": 95, "longitude": 3}]}, 400)["error"].lower()


def test_only_a_rounded_place_and_dates_are_asked_for_and_only_once(camp):
    a = Archive()
    setup(camp, a)
    assert a.asked == [(38.57, -92.17, date(2024, 12, 1), date(2024, 12, 2))]
    w = camp.get("weather")
    assert w["days"] == 2 and w["waiting"] == 0 and w["cameras"][0]["timezone"] == "America/Chicago"
    assert camp.app.keeper.run() == 0 and len(a.asked) == 1
    with camp.store.connect() as con:
        assert {(r["lat"], r["lon"]) for r in db.rows(con, "SELECT DISTINCT lat, lon FROM weather")} == {(38.57, -92.17)}


def test_the_request_itself_carries_nothing_else(monkeypatch):
    seen = []

    def urlopen(req, timeout):
        seen.append(req)
        return io.BytesIO(json.dumps({"timezone": "America/Chicago", "hourly": {"time": ["2024-12-01T00:00", "2024-12-01T01:00"], **{f: [1, None] for f in weather.FIELDS.values()}}}).encode())
    monkeypatch.setattr(weather.urllib.request, "urlopen", urlopen)
    zone, table = weather.fetch(38.57314, -92.17352, date(2024, 12, 1), date(2024, 12, 1))
    url = urllib.parse.urlparse(seen[0].full_url)
    q = dict(urllib.parse.parse_qsl(url.query))
    assert url.netloc == "archive-api.open-meteo.com" and seen[0].data is None and set(seen[0].headers) == {"User-agent"}
    assert q.pop("latitude") == "38.57" and q.pop("longitude") == "-92.17" and q.pop("start_date") == q.pop("end_date") == "2024-12-01"
    assert set(q) == {"hourly", "timezone", "temperature_unit", "wind_speed_unit", "precipitation_unit"} and set(q["hourly"].split(",")) == set(weather.FIELDS.values())
    assert zone == "America/Chicago" and [r[0] for r in table] == ["2024-12-01T00"]  # an hour the archive doesn't have yet is not kept


def test_trouble_fetching_is_said_and_stops_nothing(camp):
    setup(camp, Archive(fail=weather.Stop("No connection to Open-Meteo.")))
    w = camp.get("weather")
    assert "connection" in w["message"] and w["days"] == 0 and w["waiting"] == 2 and w["state"] == "idle"
    p = camp.get("patterns")
    assert not p["factors"] and p["working"] == 48 and camp.get("activity")["visits"]


def test_visits_are_counted_once_each_against_the_hours_the_camera_worked(camp):
    one = ids(camp, 0)
    say(camp, "assign", ids=one, state="confirmed", name="Hank")
    cam = setup(camp, Archive())
    p = camp.get("patterns")
    v = camp.get("activity")["visits"]
    assert p["visits"] == len(v) and p["left_out"] == 0 and p["hours"] == p["working"] == 48  # two days of photos: 48 working hours
    assert p["confirmed"] == sum(x["state"] == "confirmed" for x in v) >= 1 and p["ai"] == sum(x["ai"] for x in v) >= 1 and p["confirmed"] + p["ai"] + p["probable"] == p["visits"]
    photos = sum(len(ids(camp, n)) for n in range(11))
    assert p["visits"] < photos  # photos are never what is counted
    f = {x["key"]: x for x in p["factors"]}
    assert [x["title"] for x in p["factors"]][:4] == ["Temperature", "Pressure over the last 3 hours", "Pressure over the last 24 hours", "Barometric pressure"]
    for x in p["factors"]:
        assert sum(b["confirmed"] + b["ai"] + b["probable"] for b in x["bins"]) <= p["visits"] and sum(b["hours"] for b in x["bins"]) <= p["hours"]
        assert all(b["tell"] in ("none", "few", "usual", "more", "less") for b in x["bins"])
    assert sum(b["hours"] for b in f["temp"]["bins"]) == 48 and sum(b["hours"] for b in f["phase"]["bins"]) == 48
    falling = f["d3"]["bins"][0]  # every afternoon and evening in this weather
    assert falling["label"] == "Falling fast" and falling["hours"] > 0
    assert sum(b["tell"] in ("more", "less") for x in p["factors"] for b in x["bins"]) == 0  # a dozen visits prove nothing, and it doesn't pretend they do
    only = camp.get("patterns?who=confirmed")
    assert only["visits"] == only["confirmed"] == p["confirmed"] and only["ai"] == 0
    hank = next(b["id"] for b in camp.get("state")["bucks"] if b["nickname"] == "Hank")
    assert camp.get(f"patterns?buck={hank}")["visits"] == sum(x["buck_id"] == hank for x in v)
    assert camp.get(f"patterns?camera={cam}&season=2024")["visits"] == p["visits"] and camp.get("patterns?season=2020")["visits"] == 0


def test_a_sighting_shows_its_weather_and_its_sun_and_moon(camp):
    v = camp.get("activity")["visits"][0]
    assert camp.get(f"encounters/{v['encounter_id']}")["conditions"] is None  # no place yet
    setup(camp, Archive(), on=False)
    c = camp.get(f"encounters/{v['encounter_id']}")["conditions"]
    assert c["weather"] is None and c["sunrise"] < c["sunset"] and c["moon"] in sky.PHASES and 0 <= c["lit"] <= 100  # sun and moon need no internet
    setup(camp, Archive())
    w = camp.get(f"encounters/{v['encounter_id']}")["conditions"]["weather"]
    h = int(v["at"][11:13])
    assert w["temp"] == 40 + h and w["wind_from"] == "S" and w["pressure"] == round((1015 - (h - 12) * 1.5) * weather.INHG, 2) and w["d3"] == round(-4.5 * weather.INHG, 2)


def test_sun_and_moon_match_the_almanac():
    d = sky.day(41.8781, -87.6298, date(2024, 12, 27), -6)  # Chicago: sunrise 7:17, sunset 4:26 in the afternoon
    assert d["sunrise"] in ("07:16", "07:17", "07:18") and d["sunset"] in ("16:25", "16:26", "16:27")
    full = sky.look(40, -90, [datetime(2024, 12, 15, 9, 2)])
    new = sky.look(40, -90, [datetime(2024, 12, 30, 22, 27)])
    assert sky.phase(full[3][0]) == "Full moon" and full[2][0] > .995 and sky.phase(new[3][0]) == "New moon" and new[2][0] < .005


def test_a_camera_that_went_quiet_for_weeks_is_not_counted_as_working(camp):
    with camp.store.write() as con:
        con.execute("UPDATE captures SET ts=REPLACE(ts, '2024-12-02', '2024-12-20') WHERE ts LIKE '2024-12-02%'")
        days = weather.working_days(con, 1)
    assert [d.isoformat() for d in days] == ["2024-12-01", "2024-12-20"]
    with camp.store.write() as con:
        con.execute("UPDATE captures SET ts=REPLACE(ts, '2024-12-20', '2024-12-04') WHERE ts LIKE '2024-12-20%'")
        assert len(weather.working_days(con, 1)) == 4  # two quiet days between photos: the camera was on, the deer weren't there
