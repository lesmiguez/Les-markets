import { describe, expect, it } from 'vitest';
import { moonPhase, moonPosition, moonTimes, nextPhase, subsolarPoint, sunPosition, sunTimes, terminatorLat } from './astro';

const MIN = 60_000;
const DAY = 86_400_000;
const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('sun times', () => {
  // Published almanac values for London on the 2024 June solstice: 04:43 / 21:21 BST.
  it('London, 21 Jun 2024', () => {
    const t = sunTimes(Date.UTC(2024, 5, 21, 12), 51.5074, -0.1278);
    near(t.sunrise!, Date.UTC(2024, 5, 21, 3, 43), 3 * MIN);
    near(t.sunset!, Date.UTC(2024, 5, 21, 20, 21), 3 * MIN);
    near(t.solarNoon, Date.UTC(2024, 5, 21, 12, 2), 3 * MIN);
    near(t.dayLength, (16 * 60 + 38) * MIN, 5 * MIN);
  });
  // London on the 2024 December solstice: 08:04 / 15:53 GMT.
  it('London, 21 Dec 2024', () => {
    const t = sunTimes(Date.UTC(2024, 11, 21, 12), 51.5074, -0.1278);
    near(t.sunrise!, Date.UTC(2024, 11, 21, 8, 4), 3 * MIN);
    near(t.sunset!, Date.UTC(2024, 11, 21, 15, 53), 3 * MIN);
  });
  it('twilight phases are ordered', () => {
    const t = sunTimes(Date.UTC(2024, 2, 20, 18), 30.6485, -91.1565);
    const seq = [t.astroDawn!, t.nauticalDawn!, t.civilDawn!, t.sunrise!, t.goldenEnd!, t.solarNoon, t.golden!, t.sunset!, t.civilDusk!, t.nauticalDusk!, t.astroDusk!];
    for (let i = 1; i < seq.length; i++) expect(seq[i]).toBeGreaterThan(seq[i - 1]);
  });
  it('equinox day is just over 12 h at the equator', () => near(sunTimes(Date.UTC(2024, 2, 20, 12), 0, 0).dayLength, 12 * 3600_000 + 7 * MIN, 3 * MIN));
  it('the sun is on the horizon at the computed sunrise', () => {
    const t = sunTimes(Date.UTC(2024, 8, 10, 18), 30.6485, -91.1565);
    // The rise/set series and the position series are independent approximations; they agree to ~0.3°.
    near(sunPosition(t.sunrise!, 30.6485, -91.1565).altitude, -0.833, 0.35);
    near(sunPosition(t.sunset!, 30.6485, -91.1565).altitude, -0.833, 0.35);
  });
  it('polar day and polar night at Tromsø', () => {
    const summer = sunTimes(Date.UTC(2024, 5, 21, 12), 69.65, 18.96);
    expect(summer.sunrise).toBeUndefined();
    expect(summer.sunset).toBeUndefined();
    expect(summer.dayLength).toBe(DAY);
    const winter = sunTimes(Date.UTC(2024, 11, 21, 12), 69.65, 18.96);
    expect(winter.sunrise).toBeUndefined();
    expect(winter.dayLength).toBe(0);
    // Civil twilight still occurs in the polar night at this latitude.
    expect(winter.civilDawn).toBeDefined();
  });
});

describe('sun position', () => {
  it('due south and at the expected height at solar noon', () => {
    const noon = sunTimes(Date.UTC(2024, 5, 21, 12), 51.5074, -0.1278).solarNoon;
    const p = sunPosition(noon, 51.5074, -0.1278);
    near(p.azimuth, 180, 0.6);
    near(p.altitude, 90 - 51.5074 + 23.44, 0.2);
  });
  it('rises in the east, sets in the west', () => {
    const t = sunTimes(Date.UTC(2024, 2, 20, 12), 0, 0);
    near(sunPosition(t.sunrise!, 0, 0).azimuth, 90, 1.5);
    near(sunPosition(t.sunset!, 0, 0).azimuth, 270, 1.5);
  });
});

describe('subsolar point', () => {
  // The low-precision solar longitude ignores precession of the perihelion (~0.4° by the 2020s),
  // which shows up as up to ~0.16° of declination near the equinoxes.
  it('near the equator at the March 2024 equinox (20 Mar 03:06 UTC)', () => near(subsolarPoint(Date.UTC(2024, 2, 20, 3, 6)).lat, 0, 0.2));
  it('on the Tropic of Cancer at the June 2024 solstice (20 Jun 20:51 UTC)', () => near(subsolarPoint(Date.UTC(2024, 5, 20, 20, 51)).lat, 23.44, 0.05));
  it('on the Tropic of Capricorn at the December 2024 solstice (21 Dec 09:21 UTC)', () => near(subsolarPoint(Date.UTC(2024, 11, 21, 9, 21)).lat, -23.44, 0.05));
  it('longitude tracks Greenwich apparent noon', () => {
    const noon = sunTimes(Date.UTC(2024, 5, 21, 12), 51.4779, 0).solarNoon;
    near(subsolarPoint(noon).lon, 0, 0.3);
    // 6 hours later the sun is overhead 90° further west.
    near(subsolarPoint(noon + 6 * 3600_000).lon, -90, 0.5);
  });
  it('the sun is at the zenith over the subsolar point', () => {
    const t = Date.UTC(2025, 3, 2, 15, 17);
    const s = subsolarPoint(t);
    expect(sunPosition(t, s.lat, s.lon).altitude).toBeGreaterThan(89.5);
  });
  it('terminator is 90° from the subsolar point', () => {
    const s = { lat: 15, lon: -40 };
    for (const lon of [-170, -90, -40, 0, 75, 140]) {
      const lat = terminatorLat(s, lon);
      const r = Math.PI / 180;
      const cosd = Math.sin(lat * r) * Math.sin(s.lat * r) + Math.cos(lat * r) * Math.cos(s.lat * r) * Math.cos((lon - s.lon) * r);
      near(cosd, 0, 1e-9);
    }
  });
});

describe('moon', () => {
  it('full on 25 Jan 2024 17:54 UTC', () => {
    const p = moonPhase(Date.UTC(2024, 0, 25, 17, 54));
    expect(p.fraction).toBeGreaterThan(0.995);
    near(p.phase, 0.5, 0.02);
    expect(p.name).toBe('Full Moon');
  });
  it('new on 11 Jan 2024 11:57 UTC', () => {
    const p = moonPhase(Date.UTC(2024, 0, 11, 11, 57));
    expect(p.fraction).toBeLessThan(0.005);
    expect(Math.min(p.phase, 1 - p.phase)).toBeLessThan(0.02);
    expect(p.name).toBe('New Moon');
  });
  it('first quarter on 18 Jan 2024 03:53 UTC', () => {
    const p = moonPhase(Date.UTC(2024, 0, 18, 3, 53));
    near(p.fraction, 0.5, 0.02);
    near(p.phase, 0.25, 0.01);
    expect(p.name).toBe('First Quarter');
  });
  // The lunar model keeps only the largest longitude term, so syzygy times are good to a few
  // hours (observed: 1–6 h early), not minutes. Good enough for a date, not for a clock time.
  it('nextPhase finds the following full and new moons to within 7 h', () => {
    near(nextPhase(Date.UTC(2024, 0, 12), 0.5), Date.UTC(2024, 0, 25, 17, 54), 7 * 60 * MIN);
    near(nextPhase(Date.UTC(2024, 0, 12), 0), Date.UTC(2024, 1, 9, 22, 59), 7 * 60 * MIN);
    near(nextPhase(Date.UTC(2024, 7, 1), 0.5), Date.UTC(2024, 7, 19, 18, 26), 7 * 60 * MIN);
  });
  // KNOWN DOC BUG (core/astro.ts nextPhase): the comment promises "within a few minutes".
  it.fails('nextPhase is accurate to 40 minutes', () => near(nextPhase(Date.UTC(2024, 0, 12), 0.5), Date.UTC(2024, 0, 25, 17, 54), 40 * MIN));
  it('distance stays within the lunar orbit range', () => {
    for (let d = 0; d < 60; d += 3) {
      const m = moonPosition(Date.UTC(2024, 0, 1) + d * DAY, 30, -90);
      expect(m.distanceKm).toBeGreaterThan(356000);
      expect(m.distanceKm).toBeLessThan(407000);
    }
  });
  it('moonrise and moonset bracket a horizon crossing', () => {
    const lat = 30.6485, lon = -91.1565;
    const day = Date.UTC(2024, 0, 25, 6); // local midnight, CST
    const t = moonTimes(day, lat, lon);
    expect(t.rise).toBeDefined();
    expect(t.set).toBeDefined();
    // A full moon rises near sunset and sets near sunrise.
    const sun = sunTimes(day + 12 * 3600_000, lat, lon);
    near(t.rise!, sun.sunset!, 75 * MIN);
    near(t.set!, sun.sunrise!, 75 * MIN);
    expect(moonPosition(t.rise! - 20 * MIN, lat, lon).altitude).toBeLessThan(moonPosition(t.rise! + 20 * MIN, lat, lon).altitude);
    near(moonPosition(t.rise!, lat, lon).altitude, 0.133, 0.6);
  });
});
