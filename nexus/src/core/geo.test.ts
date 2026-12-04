import { describe, expect, it } from 'vitest';
import {
  bearingDeg, compassPoint, destination, distanceKm, formatUTM, fromMGRS, fromMaidenhead, fromUTM, norm180, norm360,
  parseCoordinate, regionOf, toDDM, toDMS, toMGRS, toMaidenhead, toUTM, utmZone,
} from './geo';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('great-circle', () => {
  it('one degree of longitude on the equator', () => near(distanceKm(0, 0, 0, 1), 111.195, 0.01));
  it('JFK → LHR is about 5,540 km', () => near(distanceKm(40.6413, -73.7781, 51.47, -0.4543), 5540, 20));
  it('antipodes are half the circumference', () => near(distanceKm(0, 0, 0, 180), Math.PI * 6371.0088, 0.01));
  it('zero distance', () => expect(distanceKm(30.6485, -91.1565, 30.6485, -91.1565)).toBe(0));
  it('cardinal bearings', () => {
    near(bearingDeg(0, 0, 1, 0), 0, 1e-9);
    near(bearingDeg(0, 0, 0, 1), 90, 1e-9);
    near(bearingDeg(0, 0, -1, 0), 180, 1e-9);
    near(bearingDeg(0, 0, 0, -1), 270, 1e-9);
  });
  it('JFK → LHR initial bearing is about 51°', () => near(bearingDeg(40.6413, -73.7781, 51.47, -0.4543), 51.4, 0.6));
  it('destination inverts distance and bearing', () => {
    for (const [lat, lon, brg, km] of [[30.65, -91.16, 37, 250], [-33.9, 151.2, 281, 1800], [64.1, -21.9, 120, 40], [10, 179.5, 90, 300]]) {
      const [la, lo] = destination(lat, lon, brg, km);
      near(distanceKm(lat, lon, la, lo), km, 1e-6 * km + 1e-6);
      near(norm180(bearingDeg(lat, lon, la, lo) - brg), 0, 1e-6);
    }
  });
  it('destination wraps the antimeridian', () => {
    const [, lon] = destination(0, 179.5, 90, 111.195);
    near(lon, -179.5, 0.001);
  });
  it('normalisers and compass points', () => {
    expect(norm360(-10)).toBe(350);
    expect(norm180(190)).toBe(-170);
    expect(compassPoint(0)).toBe('N');
    expect(compassPoint(359)).toBe('N');
    expect(compassPoint(45)).toBe('NE');
    expect(compassPoint(202.5)).toBe('SSW');
  });
});

describe('UTM', () => {
  it('central meridian on the equator', () => {
    const u = toUTM(0, -93);
    expect(u.zone).toBe(15);
    near(u.easting, 500000, 0.001);
    near(u.northing, 0, 0.001);
  });
  it('White House', () => {
    const u = toUTM(38.8977, -77.0365);
    expect(u.zone).toBe(18);
    expect(u.band).toBe('S');
    near(u.easting, 323394, 3);
    near(u.northing, 4307395, 3);
    expect(formatUTM(u)).toMatch(/^18S 3233\d\d 43073\d\d$/);
  });
  it('southern hemisphere uses a 10,000 km false northing', () => {
    const u = toUTM(-33.8568, 151.2153); // Sydney Opera House
    expect(u.zone).toBe(56);
    expect(u.band).toBe('H');
    expect(u.south).toBe(true);
    near(u.easting, 334873, 30);
    near(u.northing, 6252266, 30);
  });
  it('zone exceptions: south-west Norway and Svalbard', () => {
    expect(utmZone(60.39, 5.32)).toBe(32); // Bergen
    expect(utmZone(78.22, 15.65)).toBe(33); // Longyearbyen
    expect(utmZone(78.9, 11.9)).toBe(33); // Ny-Ålesund
    expect(utmZone(75, 5)).toBe(31);
    expect(utmZone(75, 25)).toBe(35);
    expect(utmZone(75, 40)).toBe(37);
    expect(utmZone(0, 180)).toBe(1);
    expect(utmZone(0, -180)).toBe(1);
  });
  it('round-trips to sub-metre accuracy', () => {
    const pts: [number, number][] = [[30.6485, -91.1565], [38.8977, -77.0365], [-33.8568, 151.2153], [51.5007, -0.1246], [-54.8, -68.3], [78.22, 15.65], [0.0001, 0.0001], [-0.0001, -179.999], [83.9, 40], [-79.9, -120], [60.39, 5.32], [35.68, 139.69]];
    for (const [lat, lon] of pts) {
      const u = toUTM(lat, lon);
      const [la, lo] = fromUTM(u.zone, u.easting, u.northing, u.south);
      near(la, lat, 1e-6);
      near(norm180(lo - lon), 0, 1e-6);
    }
  });
  it('rejects polar latitudes', () => {
    expect(() => toUTM(85, 0)).toThrow();
    expect(() => toUTM(-81, 0)).toThrow();
  });
});

describe('MGRS', () => {
  it('White House → 18S UJ 23394 07395', () => expect(toMGRS(38.8977, -77.0365)).toBe('18S UJ 23394 07395'));
  it('precision truncates, never rounds', () => {
    expect(toMGRS(38.8977, -77.0365, 4)).toBe('18S UJ 2339 0739');
    expect(toMGRS(38.8977, -77.0365, 3)).toBe('18S UJ 233 073');
    expect(toMGRS(38.8977, -77.0365, 1)).toBe('18S UJ 2 0');
  });
  it('parses with or without spaces', () => {
    const a = fromMGRS('18SUJ2339407395');
    const b = fromMGRS('18S UJ 23394 07395');
    expect(a).toEqual(b);
    near(a[0], 38.8977, 2e-5);
    near(a[1], -77.0365, 2e-5);
  });
  it('round-trips within the 1 m square, both hemispheres and zone parities', () => {
    const pts: [number, number][] = [[30.6485, -91.1565], [-33.8568, 151.2153], [51.5007, -0.1246], [-54.8, -68.3], [64.15, -21.94], [1.29, 103.85], [-1.29, 36.82], [21.3, -157.86], [78.22, 15.65], [-77.85, 166.67], [60.39, 5.32], [45, 7], [45, 13], [-45, 170.5], [0.5, -78.5], [72.5, 100]];
    for (const [lat, lon] of pts) {
      const [la, lo] = fromMGRS(toMGRS(lat, lon));
      expect(distanceKm(lat, lon, la, lo) * 1000).toBeLessThan(1.5);
    }
  });
  it('rejects malformed references', () => {
    expect(() => fromMGRS('18SUJ233940739')).toThrow();
    expect(() => fromMGRS('99ZZZ')).toThrow();
    expect(() => fromMGRS('18SIJ2339407395')).toThrow();
  });
});

describe('Maidenhead', () => {
  it('known locators', () => {
    expect(toMaidenhead(38.92, -77.065)).toBe('FM18lw');
    expect(toMaidenhead(41.714775, -72.72726)).toBe('FN31pr'); // ARRL HQ, W1AW
    expect(toMaidenhead(51.4779, -0.0015)).toBe('IO91xl'); // Greenwich
    expect(toMaidenhead(-33.8568, 151.2153)).toBe('QF56od'); // Sydney
    expect(toMaidenhead(30.6485, -91.1565)).toBe('EM40kp'); // Zachary, LA
  });
  it('shorter forms', () => {
    expect(toMaidenhead(38.92, -77.065, 2)).toBe('FM18');
    expect(toMaidenhead(38.92, -77.065, 1)).toBe('FM');
  });
  it('centre of the square maps back to the same locator', () => {
    for (const loc of ['FM18lw', 'FN31pr', 'IO91xl', 'QF56od', 'AA00aa', 'RR99xx', 'JJ00']) {
      const [lat, lon] = fromMaidenhead(loc);
      expect(toMaidenhead(lat, lon, loc.length / 2)).toBe(loc);
    }
  });
  it('rejects bad locators', () => {
    expect(() => fromMaidenhead('ZZ99')).toThrow();
    expect(() => fromMaidenhead('FM1')).toThrow();
  });
});

describe('display formats', () => {
  it('DMS', () => expect(toDMS(38.8977, -77.0365)).toBe('38°53′51.7″N 77°02′11.4″W'));
  it('DMS carries seconds that round to 60', () => expect(toDMS(9.99999999, -0.00000001)).toBe('10°00′00.0″N 0°00′00.0″W'));
  it('DDM', () => expect(toDDM(38.8977, -77.0365)).toBe('38°53.8620′N 77°02.1900′W'));
});

describe('parseCoordinate', () => {
  const at = (s: string, lat: number, lon: number, fmt: string, tol = 1e-4) => {
    const p = parseCoordinate(s);
    expect(p.format).toBe(fmt);
    near(p.lat, lat, tol);
    near(p.lon, lon, tol);
  };
  it('decimal degrees', () => {
    at('38.8977, -77.0365', 38.8977, -77.0365, 'DD');
    at('38.8977 -77.0365', 38.8977, -77.0365, 'DD');
    at('-33.8568;151.2153', -33.8568, 151.2153, 'DD');
  });
  it('DMS with trailing hemisphere letters', () => {
    at('38°53′51.7″N 77°02′11.4″W', 38.8977, -77.0365, 'DMS');
    at(`38 53 51.7 N, 77 02 11.4 W`, 38.8977, -77.0365, 'DMS');
    at(`33°51'24.5"S 151°12'55.1"E`, -33.8568, 151.2153, 'DMS');
  });
  it('longitude-first input with hemisphere letters', () => at('77°02′11.4″W 38°53′51.7″N', 38.8977, -77.0365, 'DMS'));
  it('round-trips its own DMS output', () => {
    for (const [lat, lon] of [[30.6485, -91.1565], [-33.8568, 151.2153], [51.5007, -0.1246], [-12.05, -77.04]]) at(toDMS(lat, lon), lat, lon, 'DMS', 2e-5);
  });
  // KNOWN BUG (core/geo.ts parseCoordinate, DMS branch): a minute mark that is not followed by
  // seconds is not consumed, so the first part ends before its hemisphere letter and that letter
  // is then read as a *leading* hemisphere of the second part. West/South longitudes come back
  // positive — including for NEXUS's own toDDM() output. Remove `.fails` once fixed.
  it.fails('degrees and decimal minutes keep their hemisphere', () => at("38°53.862'N 77°02.190'W", 38.8977, -77.0365, 'DMS'));
  it.fails('round-trips its own DDM output', () => {
    for (const [lat, lon] of [[30.6485, -91.1565], [-12.05, -77.04]]) at(toDDM(lat, lon), lat, lon, 'DMS', 2e-6);
  });
  // KNOWN BUG (same branch): with leading hemisphere letters the first part greedily takes the
  // second part's letter as its own trailing hemisphere, so the longitude loses its sign.
  it.fails('leading hemisphere letters', () => at('N 38 53 51.7 W 77 02 11.4', 38.8977, -77.0365, 'DMS'));
  it('UTM', () => {
    at('18S 323394 4307395', 38.8977, -77.0365, 'UTM');
    at('56H 334873 6252266', -33.8568, 151.2153, 'UTM', 5e-4);
  });
  it('MGRS', () => {
    at('18SUJ2339407395', 38.8977, -77.0365, 'MGRS');
    at('18S UJ 23394 07395', 38.8977, -77.0365, 'MGRS');
  });
  it('Maidenhead', () => at('FN31pr', 41.729, -72.708, 'Maidenhead', 0.03));
  it('errors', () => {
    expect(() => parseCoordinate('')).toThrow();
    expect(() => parseCoordinate('hello')).toThrow();
    expect(() => parseCoordinate('95, 10')).toThrow();
    expect(() => parseCoordinate('10, 190')).toThrow();
  });
});

describe('regionOf', () => {
  it('coarse regions', () => {
    expect(regionOf(30.65, -91.16)).toBe('North America');
    expect(regionOf(-23.5, -46.6)).toBe('South America');
    expect(regionOf(48.85, 2.35)).toBe('Europe');
    expect(regionOf(-1.29, 36.82)).toBe('Africa');
    expect(regionOf(35.68, 139.69)).toBe('Asia');
    expect(regionOf(-33.86, 151.21)).toBe('Oceania');
    expect(regionOf(-75, 0)).toBe('Antarctica');
  });
});
