import { describe, it, expect } from 'vitest';
import * as rf from './rf';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('wavelength and antennas', () => {
  it('wavelength', () => {
    near(rf.wavelengthM(146), 2.0534, 1e-3);
    near(rf.wavelengthM(7.15), 41.93, 0.01);
    near(rf.freqMHz(rf.wavelengthM(462.5625)), 462.5625, 1e-9);
  });
  it('half-wave dipole matches the 468/f rule', () => {
    // 468 / 7.15 MHz = 65.45 ft = 19.95 m
    near(rf.antennaLengths(7.15).dipole, 19.95, 0.03);
    near(rf.antennaLengths(146).dipole * 3.28084, 468 / 146, 0.01);
  });
  it('quarter-wave vertical matches 234/f', () => near(rf.antennaLengths(146).quarterVertical * 3.28084, 234 / 146, 0.005));
  it('velocity factor shortens elements', () => near(rf.antennaLengths(14.2, 0.95).dipole / rf.antennaLengths(14.2).dipole, 0.95, 1e-9));
  it('full-wave loop matches 1005/f', () => near(rf.antennaLengths(7.1).loop * 3.28084, 1005 / 7.1, 0.1));
  it('yagi elements are ordered reflector > driven > director', () => {
    const y = rf.antennaLengths(435).yagi;
    expect(y.reflector).toBeGreaterThan(y.driven);
    expect(y.driven).toBeGreaterThan(y.director);
  });
});

describe('horizon and path', () => {
  it('radio horizon: 4.12·√h km', () => {
    near(rf.horizonKm(10), 4.12 * Math.sqrt(10), 0.05);
    near(rf.horizonKm(100), 41.2, 0.2);
  });
  it('geometric horizon is shorter than the radio horizon', () => {
    near(rf.horizonKm(100, 1), 35.7, 0.1);
    expect(rf.horizonKm(100)).toBeGreaterThan(rf.horizonKm(100, 1));
  });
  it('two-antenna range adds both horizons', () => near(rf.losRangeKm(30, 2), rf.horizonKm(30) + rf.horizonKm(2), 1e-9));
  it('first Fresnel zone mid-path: 17.3·√(d/4f)', () => {
    // 10 km at 2.4 GHz → 17.31·√(10/(4·2.4)) = 17.67 m
    near(rf.fresnelRadiusM(2400, 5, 5), 17.67, 0.05);
    near(rf.fresnelRadiusM(915, 2, 8), Math.sqrt((rf.wavelengthM(915) * 2000 * 8000) / 10000), 1e-9);
  });
  it('earth bulge mid-path of 40 km at k=4/3 is about 23.5 m', () => near(rf.earthBulgeM(20, 20), 23.55, 0.1));
});

describe('loss and link budget', () => {
  it('FSPL reference values', () => {
    near(rf.fsplDb(2400, 1), 100.05, 0.02);
    near(rf.fsplDb(146, 50), 109.71, 0.02);
    near(rf.fsplDb(915, 10) - rf.fsplDb(915, 5), 6.02, 0.01);
  });
  it('link budget and its zero-margin distance agree', () => {
    const p = { txDbm: 20, txGain: 3, txLoss: 1, rxGain: 3, rxLoss: 1, mhz: 915, km: 10, sensDbm: -120 };
    const b = rf.linkBudget(p);
    near(b.eirpDbm, 22, 1e-9);
    near(b.rxDbm, 22 - rf.fsplDb(915, 10) + 2, 1e-9);
    near(rf.linkBudget({ ...p, km: b.maxKm }).marginDb, 0, 1e-6);
  });
});

describe('levels', () => {
  it('dBm ↔ watts', () => {
    near(rf.wattsToDbm(1), 30, 1e-9);
    near(rf.wattsToDbm(5), 36.99, 0.01);
    near(rf.dbmToWatts(50), 100, 1e-9);
  });
  it('dBm ↔ microvolts at 50 Ω', () => {
    near(rf.dbmToMicrovolts(-107), 1.0, 0.01); // 1 µV ≈ −107 dBm
    near(rf.dbmToMicrovolts(-73), 50.1, 0.1); // S9 = 50 µV
    near(rf.microvoltsToDbm(0.25), -119.03, 0.02);
  });
  it('S-meter', () => {
    expect(rf.sMeter(-73)).toBe('S9');
    expect(rf.sMeter(-79)).toBe('S8');
    expect(rf.sMeter(-53)).toBe('S9+20 dB');
    expect(rf.sMeter(-93, true)).toBe('S9');
  });
  it('EIRP and ERP differ by 2.15 dB', () => {
    const r = rf.radiatedPower(50, 6, 2);
    near(r.eirpW, 50 * 10 ** 0.4, 0.01);
    near(10 * Math.log10(r.eirpW / r.erpW), 2.15, 1e-9);
  });
});

describe('match', () => {
  it('VSWR 2:1', () => {
    const m = rf.matchFromVswr(2);
    near(m.returnLossDb, 9.54, 0.01);
    near(m.reflectedPct, 11.11, 0.01);
    near(m.mismatchLossDb, 0.512, 0.002);
  });
  it('VSWR 1.5:1 and 3:1', () => {
    near(rf.matchFromVswr(1.5).returnLossDb, 13.98, 0.01);
    near(rf.matchFromVswr(3).reflectedPct, 25, 1e-9);
  });
  it('return loss round-trips', () => near(rf.matchFromReturnLoss(rf.matchFromVswr(1.8).returnLossDb).vswr, 1.8, 1e-9));
  it('forward/reflected power', () => near(rf.vswrFromPower(100, 4), 1.5, 1e-9));
  it('a perfect match has no loss', () => {
    expect(rf.matchFromVswr(1).mismatchLossDb).toBeCloseTo(0, 12);
    expect(rf.matchFromVswr(1).returnLossDb).toBe(Infinity);
  });
});

describe('coax', () => {
  const c = (id: string) => rf.COAX.find((x) => x.id === id)!;
  it('LMR-400 matches the published 150 MHz and 450 MHz figures', () => {
    // Times Microwave: 1.5 dB/100 ft at 150 MHz, 2.7 dB/100 ft at 450 MHz.
    near(rf.coaxLossDb(c('lmr400'), 150, 30.48), 1.5, 0.15);
    near(rf.coaxLossDb(c('lmr400'), 450, 30.48), 2.7, 0.2);
  });
  it('RG-58 is far lossier than LMR-400', () => expect(rf.coaxLossDb(c('rg58'), 450, 30) / rf.coaxLossDb(c('lmr400'), 450, 30)).toBeGreaterThan(3));
  it('loss scales with length', () => near(rf.coaxLossDb(c('rg213'), 146, 60), 2 * rf.coaxLossDb(c('rg213'), 146, 30), 1e-9));
  it('standing waves add loss, and none when matched', () => {
    near(rf.totalLineLossDb(3, 1), 3, 1e-9);
    expect(rf.totalLineLossDb(3, 3)).toBeGreaterThan(3.5);
  });
  it('quarter-wave section in solid-PE coax at 146 MHz', () => near(rf.cableSectionM(146, 0.25, 0.66), 0.3388, 1e-3));
});

describe('repeater conventions', () => {
  it('2 m', () => {
    expect(rf.repeaterOffset(146.94)).toMatchObject({ shift: '−', inputMHz: 146.34 });
    expect(rf.repeaterOffset(147.12)).toMatchObject({ shift: '+', inputMHz: 147.72 });
    expect(rf.repeaterOffset(145.23)).toMatchObject({ shift: '−', inputMHz: 144.63 });
  });
  it('70 cm and GMRS', () => {
    expect(rf.repeaterOffset(444.5)).toMatchObject({ shift: '+', inputMHz: 449.5 });
    expect(rf.repeaterOffset(462.675)).toMatchObject({ shift: '+', inputMHz: 467.675 });
  });
  it('no convention outside repeater bands', () => expect(rf.repeaterOffset(27.185)).toBeNull());
});

describe('ionosphere rules of thumb', () => {
  it('foF2 rises with solar flux and with the sun', () => {
    expect(rf.estimateFoF2(180, 60)).toBeGreaterThan(rf.estimateFoF2(70, 60));
    expect(rf.estimateFoF2(120, 60)).toBeGreaterThan(rf.estimateFoF2(120, -30));
    expect(rf.estimateFoF2(70, -40)).toBeGreaterThan(1.5);
    expect(rf.estimateFoF2(250, 90)).toBeLessThan(18);
  });
  it('MUF grows with path length up to about 3× foF2', () => {
    near(rf.mufForPath(8, 0), 8, 1e-6);
    expect(rf.mufForPath(8, 3000)).toBeGreaterThan(rf.mufForPath(8, 1000));
    const f = rf.mufForPath(8, 4000) / 8;
    expect(f).toBeGreaterThan(2.7);
    expect(f).toBeLessThan(3.6);
  });
  it('D-RAP highest affected frequency: M1 ≈ 15 MHz, X1 ≈ 25 MHz', () => {
    near(rf.drapHafMHz(1e-5), 15, 1e-9);
    near(rf.drapHafMHz(1e-4), 25, 1e-9);
    expect(rf.drapHafMHz(1e-7)).toBe(0);
  });
});
