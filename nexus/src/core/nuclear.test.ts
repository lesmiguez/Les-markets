import { describe, it, expect } from 'vitest';
import { zoneOf, downwindOffset, isDownwind, weaponEffects, RAD_EVENTS } from './nuclear';

describe('nuclear reference maths', () => {
  it('classifies emergency planning zones at 10 and 50 miles', () => {
    expect(zoneOf(10)).toBe('plume');
    expect(zoneOf(16.2)).toBe('ingestion');
    expect(zoneOf(80)).toBe('ingestion');
    expect(zoneOf(81)).toBe('outside');
  });
  it('knows when you are downwind', () => {
    // You are due east of the site (bearing 90). A west wind (from 270) blows toward you.
    expect(downwindOffset(90, 270)).toBeCloseTo(0);
    expect(isDownwind(downwindOffset(90, 270), 15)).toBe(true);
    // An east wind blows away from you.
    expect(downwindOffset(90, 90)).toBeCloseTo(180);
    expect(isDownwind(downwindOffset(90, 90), 15)).toBe(false);
    // Wrap-around: you are at bearing 350, wind from 175 travels toward 355.
    expect(downwindOffset(350, 175)).toBeCloseTo(5);
    // Calm air has no meaningful direction.
    expect(isDownwind(0, 1)).toBe(false);
  });
  it('matches published reference radii for 15 kt within 15 %', () => {
    const e = Object.fromEntries(weaponEffects(15).map((x) => [x.id, x.km]));
    expect(e.psi5).toBeGreaterThan(1.67 * 0.85);
    expect(e.psi5).toBeLessThan(1.67 * 1.15);
    expect(e.psi1).toBeGreaterThan(4.52 * 0.85);
    expect(e.psi1).toBeLessThan(4.52 * 1.15);
    expect(e.burn3).toBeGreaterThan(1.91 * 0.85);
    expect(e.burn3).toBeLessThan(1.91 * 1.15);
  });
  it('scales blast with the cube root of yield', () => {
    const a = weaponEffects(100).find((x) => x.id === 'psi5')!.km;
    const b = weaponEffects(800).find((x) => x.id === 'psi5')!.km;
    expect(b / a).toBeCloseTo(2, 5);
  });
  it('recognises radiological alert names', () => {
    expect(RAD_EVENTS.test('Nuclear Power Plant Warning')).toBe(true);
    expect(RAD_EVENTS.test('Radiological Hazard Warning')).toBe(true);
    expect(RAD_EVENTS.test('Flash Flood Warning')).toBe(false);
  });
});
