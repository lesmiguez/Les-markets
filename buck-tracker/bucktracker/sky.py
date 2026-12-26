"""Sun and moon, worked out on this computer from the date and the place. Nothing is looked up anywhere.

Low-precision series from Meeus, "Astronomical Algorithms": the sun to about 0.01 degrees, the moon to about 0.1 degrees, which puts
rise and set times within a couple of minutes on level ground. Trees and hills move them more than that.
"""
from datetime import datetime, timedelta, timezone

import numpy as np

PHASES = ("New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent")
# D, M, M', F, then the term in longitude (millionths of a degree) and in distance (metres)
LONG = np.array([(0, 0, 1, 0, 6288774, -20905355), (2, 0, -1, 0, 1274027, -3699111), (2, 0, 0, 0, 658314, -2955968), (0, 0, 2, 0, 213618, -569925), (0, 1, 0, 0, -185116, 48888),
                 (0, 0, 0, 2, -114332, -3149), (2, 0, -2, 0, 58793, 246158), (2, -1, -1, 0, 57066, -152138), (2, 0, 1, 0, 53322, -170733), (2, -1, 0, 0, 45758, -204586),
                 (0, 1, -1, 0, -40923, -129620), (1, 0, 0, 0, -34720, 108743), (0, 1, 1, 0, -30383, 104755), (2, 0, 0, -2, 15327, 10321), (0, 0, 1, 2, -12528, 0),
                 (0, 0, 1, -2, 10980, 79661), (4, 0, -1, 0, 10675, -34782), (0, 0, 3, 0, 10034, -23210), (4, 0, -2, 0, 8548, -21636), (2, 1, -1, 0, -7888, 24208),
                 (2, 1, 0, 0, -6766, 30824), (1, 0, -1, 0, -5163, -8379), (1, 1, 0, 0, 4987, -16675), (2, -1, 1, 0, 4036, -12831)], float)
LAT = np.array([(0, 0, 0, 1, 5128122), (0, 0, 1, 1, 280602), (0, 0, 1, -1, 277693), (2, 0, 0, -1, 173237), (2, 0, -1, 1, 55413), (2, 0, -1, -1, 46271), (2, 0, 0, 1, 32573),
                (0, 0, 2, 1, 17198), (2, 0, 1, -1, 9266), (0, 0, 2, -1, 8822), (2, -1, 0, -1, 8216), (2, 0, -2, -1, 4324), (2, 0, 1, 1, 4200), (2, 1, 0, -1, -3359),
                (2, -1, -1, 1, 2463), (2, -1, 0, 1, 2211), (2, -1, -1, -1, 2065), (0, 1, -1, -1, -1870), (4, 0, -1, -1, 1828), (0, 1, 0, 1, -1794)], float)
EPOCH = datetime(2000, 1, 1, 12, tzinfo=timezone.utc)
rad, deg = np.radians, np.degrees


def centuries(utc):
    """Julian centuries since 2000 for one time or a list of them (datetimes in UTC, with or without tzinfo)."""
    one = isinstance(utc, datetime)
    t = np.array([(u.replace(tzinfo=timezone.utc) - EPOCH).total_seconds() for u in ([utc] if one else utc)]) / 86400 / 36525
    return t


def equatorial(lon, lat, T):
    e = rad(23.439291 - 0.0130042 * T)
    lon, lat = rad(lon), rad(lat)
    return np.arctan2(np.sin(lon) * np.cos(e) - np.tan(lat) * np.sin(e), np.cos(lon)), np.arcsin(np.sin(lat) * np.cos(e) + np.cos(lat) * np.sin(e) * np.sin(lon))


def sun(T):
    """Ecliptic longitude in degrees, right ascension and declination in radians."""
    L, M = 280.46646 + 36000.76983 * T, rad(357.52911 + 35999.05029 * T)
    lon = L + (1.914602 - 0.004817 * T) * np.sin(M) + 0.019993 * np.sin(2 * M) + 0.000289 * np.sin(3 * M) - 0.00569 - 0.00478 * np.sin(rad(125.04 - 1934.136 * T))
    return (lon % 360, *equatorial(lon, 0, T))


def moon(T):
    """Ecliptic longitude in degrees, right ascension and declination in radians, distance in kilometres."""
    L = 218.3164477 + 481267.88123421 * T
    args = np.stack([rad(297.8501921 + 445267.1114034 * T), rad(357.5291092 + 35999.0502909 * T), rad(134.9633964 + 477198.8675055 * T), rad(93.2720950 + 483202.0175233 * T)])
    E = 1 - 0.002516 * T
    a = LONG[:, :4] @ args
    e = E[None, :] ** np.abs(LONG[:, 1:2])
    lon = L + (LONG[:, 4:5] * e * np.sin(a)).sum(0) / 1e6
    far = 385000.56 + (LONG[:, 5:6] * e * np.cos(a)).sum(0) / 1e3
    lat = (LAT[:, 4:5] * E[None, :] ** np.abs(LAT[:, 1:2]) * np.sin(LAT[:, :4] @ args)).sum(0) / 1e6
    return (lon % 360, *equatorial(lon, lat, T), far)


def height(lat, lon, T, ra, dec):
    """Degrees above the horizon, seen from the centre of the earth."""
    turn = rad(280.46061837 + 360.98564736629 * T * 36525 + 0.000387933 * T * T + lon) - ra
    return deg(np.arcsin(np.sin(rad(lat)) * np.sin(dec) + np.cos(rad(lat)) * np.cos(dec) * np.cos(turn)))


def look(lat, lon, utc):
    """For each time: the sun's height, the moon's height above where it rises and sets, the lit share of the moon (0 to 1), and how far round its cycle it is (0 new, 180 full)."""
    T = centuries(utc)
    sl, sra, sdec = sun(T)
    ml, mra, mdec, far = moon(T)
    apart = np.arccos(np.clip(np.sin(sdec) * np.sin(mdec) + np.cos(sdec) * np.cos(mdec) * np.cos(sra - mra), -1, 1))
    angle = np.arctan2(149597870.7 * np.sin(apart), far - 149597870.7 * np.cos(apart))
    rises = 0.7275 * deg(np.arcsin(6378.14 / far)) - 0.5667  # the moon is close enough that where you stand on the earth matters
    return height(lat, lon, T, sra, sdec), height(lat, lon, T, mra, mdec) - rises, (1 + np.cos(angle)) / 2, (ml - sl) % 360


def phase(cycle):
    return PHASES[int(((cycle + 22.5) % 360) // 45)]


def crossings(times, h, level=0.0):
    """(when it comes up, when it goes down) within the times given, or None for either."""
    up = down = None
    h = h - level
    for i in np.nonzero(np.sign(h[:-1]) != np.sign(h[1:]))[0]:
        at = times[i] + (times[i + 1] - times[i]) * float(h[i] / (h[i] - h[i + 1]))
        if h[i] < 0 and up is None:
            up = at
        elif h[i] >= 0 and down is None:
            down = at
    return up, down


def day(lat, lon, date, offset):
    """One calendar day at a place: local times of sunrise, sunset, moonrise and moonset, and the moon at local noon. `offset` is hours ahead of UTC."""
    start = datetime(date.year, date.month, date.day) - timedelta(hours=offset)
    times = [start + timedelta(minutes=5 * k) for k in range(289)]
    s, m, lit, cycle = look(lat, lon, times)
    local = lambda t: None if t is None else (t + timedelta(hours=offset) + timedelta(seconds=30)).strftime("%H:%M")
    rise, set_ = crossings(times, s, -0.833)
    mrise, mset = crossings(times, m)
    return {"sunrise": local(rise), "sunset": local(set_), "moonrise": local(mrise), "moonset": local(mset), "moon": phase(cycle[144]), "lit": round(float(lit[144]) * 100), "cycle": round(float(cycle[144]), 1)}


def offset(zone, local):
    """Hours ahead of UTC for a local date and time. The camera's time zone when this computer knows it, otherwise this computer's own."""
    try:
        from zoneinfo import ZoneInfo
        return local.replace(tzinfo=ZoneInfo(zone)).utcoffset().total_seconds() / 3600
    except Exception:  # noqa: BLE001 - no time zone list on this computer, or no zone for the camera yet
        return local.astimezone().utcoffset().total_seconds() / 3600
