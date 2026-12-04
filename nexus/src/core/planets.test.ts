import { describe, it, expect } from 'vitest';
import { equatorial, bodyState, separation, horizontal, precessJ2000, heliocentric, riseTransitSet, darkness, bodyHorizontal, gmst, fromHorizontal } from './planets';
import { sunPosition, sunTimes } from './astro';
import { STARS, CONSTELLATION_LINES, CONSTELLATIONS } from './stars';

const MIN = 60000;
const star = (name: string) => STARS.find((s) => s.name === name)!;

describe('star catalogue', () => {
  it('has the expected size and ordering', () => {
    expect(STARS.length).toBeGreaterThan(800);
    expect(STARS[0].name).toBe('Sirius');
    expect(CONSTELLATION_LINES.length).toBeGreaterThan(80);
    expect(CONSTELLATIONS.length).toBe(89); // Serpens is listed as two parts
  });
  it('places well-known stars correctly (J2000)', () => {
    const known: [string, number, number, number][] = [
      ['Sirius', 101.287, -16.716, -1.46],
      ['Vega', 279.235, 38.784, 0.03],
      ['Polaris', 37.954, 89.264, 1.98],
      ['Betelgeuse', 88.793, 7.407, 0.5],
      ['Rigel', 78.634, -8.202, 0.13],
      ['Antares', 247.352, -26.432, 1.0],
    ];
    for (const [n, ra, dec, mag] of known) {
      const s = star(n);
      expect(s, n).toBeTruthy();
      expect(Math.abs(s.ra - ra), n).toBeLessThan(0.05);
      expect(Math.abs(s.dec - dec), n).toBeLessThan(0.05);
      expect(Math.abs(s.mag - mag), n).toBeLessThan(0.2);
    }
  });
});

describe('frames', () => {
  it('sidereal time at J2000 is 280.46°', () => expect(gmst(Date.UTC(2000, 0, 1, 12))).toBeCloseTo(280.4606, 2));
  it('Polaris sits at the observer latitude', () => {
    for (const [lat, lon] of [[30.65, -91.16], [51.5, 0], [64.1, -21.9]]) {
      for (const h of [0, 7, 15]) {
        const t = Date.UTC(2026, 5, 10, h);
        const p = precessJ2000(star('Polaris').ra, star('Polaris').dec, t);
        expect(Math.abs(horizontal(p.ra, p.dec, t, lat, lon).alt - lat)).toBeLessThan(0.8);
      }
    }
  });
  it('precession moves Polaris toward the pole by 2026', () => {
    expect(precessJ2000(37.954, 89.264, Date.UTC(2026, 0, 1)).dec).toBeGreaterThan(89.3);
  });
  it('horizontal ↔ equatorial round-trips', () => {
    const t = Date.UTC(2026, 2, 3, 4, 5);
    const h = horizontal(123.4, -12.3, t, 30.65, -91.16);
    const e = fromHorizontal(h.alt, h.az, t, 30.65, -91.16);
    expect(e.ra).toBeCloseTo(123.4, 6);
    expect(e.dec).toBeCloseTo(-12.3, 6);
  });
});

describe('sun', () => {
  it('J2000 position', () => {
    const s = equatorial('sun', Date.UTC(2000, 0, 1, 12));
    expect(Math.abs(s.ra - 281.29)).toBeLessThan(0.1);
    expect(Math.abs(s.dec + 23.03)).toBeLessThan(0.05);
    expect(s.dist).toBeCloseTo(0.9833, 3);
  });
  it('agrees with the independent core/astro solar position', () => {
    for (const [lat, lon] of [[30.65, -91.16], [-33.86, 151.21], [69.65, 18.96]]) {
      for (let d = 0; d < 360; d += 37) {
        const t = Date.UTC(2026, 0, 1, 5) + d * 86400000 + d * 1234567;
        const a = sunPosition(t, lat, lon), b = bodyHorizontal('sun', t, lat, lon);
        expect(Math.abs(a.altitude - b.alt)).toBeLessThan(0.3);
        if (Math.abs(b.alt) < 80) expect(Math.abs(((a.azimuth - b.az + 540) % 360) - 180)).toBeLessThan(0.6);
      }
    }
  });
  it('sunset and twilight match core/astro to a few minutes', () => {
    const noon = Date.UTC(2026, 11, 4, 18); // local noon, Zachary LA
    const ref = sunTimes(noon, 30.6485, -91.1565);
    const d = darkness(noon, 30.6485, -91.1565);
    expect(Math.abs(d.sunset! - ref.sunset!)).toBeLessThan(4 * MIN);
    expect(Math.abs(d.astroDusk! - ref.astroDusk!)).toBeLessThan(6 * MIN);
    const r = riseTransitSet('sun', noon, 30.6485, -91.1565);
    expect(Math.abs(r.set! - ref.sunset!)).toBeLessThan(4 * MIN);
  });
});

describe('planets against known events', () => {
  it('Mars closest approach 2003-08-27 was 0.3727 AU', () => {
    expect(Math.abs(equatorial('mars', Date.UTC(2003, 7, 27, 9, 51)).dist - 0.37272)).toBeLessThan(0.002);
  });
  it('Jupiter–Saturn great conjunction 2020-12-21 (0.10° apart)', () => {
    const t = Date.UTC(2020, 11, 21, 18, 20);
    const j = equatorial('jupiter', t), s = equatorial('saturn', t);
    expect(separation(j, s)).toBeLessThan(0.35);
    expect(Math.abs(j.ra - 302.6)).toBeLessThan(0.5);
    expect(Math.abs(j.dec + 20.5)).toBeLessThan(0.4);
  });
  it('Venus transit 2012-06-06 and Mercury transit 2019-11-11 put the planet on the solar disc', () => {
    const tv = Date.UTC(2012, 5, 6, 1, 29);
    expect(separation(equatorial('venus', tv), equatorial('sun', tv))).toBeLessThan(0.27);
    expect(bodyState('venus', tv, 0, 0).illum).toBeLessThan(0.01);
    const tm = Date.UTC(2019, 10, 11, 15, 20);
    expect(separation(equatorial('mercury', tm), equatorial('sun', tm))).toBeLessThan(0.27);
  });
  it('oppositions: Jupiter 2022-09-26 (3.95 AU, mag −2.9), Saturn 2023-08-27, Neptune 2024-09-21', () => {
    const j = bodyState('jupiter', Date.UTC(2022, 8, 26, 19, 33), 0, 0);
    expect(j.elongation).toBeGreaterThan(178);
    expect(Math.abs(j.dist - 3.9525)).toBeLessThan(0.01);
    expect(Math.abs(j.mag + 2.9)).toBeLessThan(0.2);
    expect(bodyState('saturn', Date.UTC(2023, 7, 27, 8, 28), 0, 0).elongation).toBeGreaterThan(177);
    expect(bodyState('neptune', Date.UTC(2024, 8, 21, 0, 17), 0, 0).elongation).toBeGreaterThan(178);
  });
  it('Venus at greatest brilliancy is about magnitude −4.6 or brighter', () => {
    let best = 0;
    for (let d = 0; d < 600; d += 3) best = Math.min(best, bodyState('venus', Date.UTC(2025, 0, 1) + d * 86400000, 0, 0).mag);
    expect(best).toBeLessThan(-4.5);
    expect(best).toBeGreaterThan(-5.1);
  });
  it('heliocentric distances stay inside each orbit', () => {
    const r = (id: Parameters<typeof heliocentric>[0]) => {
      const p = heliocentric(id, Date.UTC(2026, 11, 4));
      return Math.hypot(p.x, p.y, p.z);
    };
    expect(r('mercury')).toBeGreaterThan(0.307);
    expect(r('mercury')).toBeLessThan(0.467);
    expect(r('earth')).toBeGreaterThan(0.983);
    expect(r('earth')).toBeLessThan(1.017);
    expect(r('neptune')).toBeGreaterThan(29.8);
    expect(r('neptune')).toBeLessThan(30.4);
  });
});

describe('moon', () => {
  it('covers the Sun at the 2024-04-08 total eclipse and opposes it at the 2025-03-14 lunar eclipse', () => {
    const t = Date.UTC(2024, 3, 8, 18, 18);
    expect(separation(equatorial('moon', t), equatorial('sun', t))).toBeLessThan(0.8);
    expect(bodyState('moon', t, 0, 0).illum).toBeLessThan(0.01);
    const f = bodyState('moon', Date.UTC(2025, 2, 14, 6, 59), 0, 0);
    expect(f.elongation).toBeGreaterThan(178.5);
    expect(f.illum).toBeGreaterThan(0.999);
  });
  it('distance stays within the lunar orbit', () => {
    for (let d = 0; d < 60; d += 2) {
      const km = equatorial('moon', Date.UTC(2026, 0, 1) + d * 86400000).dist * 149597870.7;
      expect(km).toBeGreaterThan(356000);
      expect(km).toBeLessThan(407000);
    }
  });
});
