import { describe, it, expect } from 'vitest';
import * as F from './fin-math';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('time value', () => {
  it('compound growth without contributions matches the closed form', () => {
    const g = F.compoundGrowth({ start: 10000, monthly: 0, annualRate: 0.06, years: 10 });
    near(g[10].balance, 10000 * (1 + 0.06 / 12) ** 120, 1e-6);
    expect(g[10].contributed).toBe(10000);
  });
  it('contributions follow the annuity formula', () => {
    const g = F.compoundGrowth({ start: 0, monthly: 500, annualRate: 0.07, years: 30 });
    const r = 0.07 / 12;
    near(g[30].balance, (500 * ((1 + r) ** 360 - 1)) / r, 1e-4);
    expect(g[30].contributed).toBe(180000);
  });
  it('real balance deflates by inflation', () => {
    const g = F.compoundGrowth({ start: 1000, monthly: 0, annualRate: 0.05, years: 5, inflation: 0.03 });
    near(g[5].real, g[5].balance / 1.03 ** 5, 1e-9);
  });
  it('CAGR, doubling, real rate', () => {
    near(F.cagr(100, 200, 10), 0.071773, 1e-6);
    near(F.doublingYears(0.07).exact, 10.2448, 1e-3);
    near(F.doublingYears(0.08).rule72, 9, 1e-9);
    near(F.realRate(0.05, 0.03), 0.019417, 1e-6);
  });
});

describe('loans', () => {
  it('30-year 300k at 6.5% pays 1896.20 a month', () => {
    near(F.levelPayment(300000, 0.065, 360), 1896.2, 0.01);
  });
  it('schedule ends at zero and sums correctly', () => {
    const a = F.amortize(300000, 0.065, 360);
    expect(a.months).toBe(360);
    near(a.rows[359].balance, 0, 0.01);
    near(a.totalPaid - a.totalInterest, 300000, 0.01);
    near(a.totalInterest, 382633, 5);
  });
  it('extra payments shorten the loan and cut interest', () => {
    const a = F.amortize(300000, 0.065, 360), b = F.amortize(300000, 0.065, 360, 300);
    expect(b.months).toBeLessThan(a.months);
    expect(b.totalInterest).toBeLessThan(a.totalInterest);
    near(b.totalPaid - b.totalInterest, 300000, 0.01);
  });
  it('zero rate is straight-line', () => near(F.levelPayment(1200, 0, 12), 100, 1e-9));
});

describe('bonds', () => {
  it('prices at par when coupon equals yield', () => near(F.bondPrice({ coupon: 0.05, ytm: 0.05, years: 10 }).price, 100, 1e-9));
  it('10y 4% at 5% yield', () => {
    const b = F.bondPrice({ coupon: 0.04, ytm: 0.05, years: 10 });
    near(b.price, 92.2054, 1e-3);
    expect(b.macaulay).toBeGreaterThan(8.2);
    expect(b.macaulay).toBeLessThan(8.3);
    near(b.modified, b.macaulay / 1.025, 1e-9);
    expect(b.convexity).toBeGreaterThan(70);
  });
  it('duration predicts a small yield move', () => {
    const a = F.bondPrice({ coupon: 0.04, ytm: 0.05, years: 10 }), b = F.bondPrice({ coupon: 0.04, ytm: 0.0501, years: 10 });
    near(a.price - b.price, a.dv01, 1e-4);
  });
  it('yield inverts price', () => near(F.bondYield({ coupon: 0.04, price: 92.2054, years: 10 }), 0.05, 1e-5));
  it('T-bill conversions', () => {
    const t = F.tbill({ days: 91, discount: 0.05 });
    near(t.price, 98.7361, 1e-3);
    near(t.bey, 0.05134, 1e-4);
    near(F.tbill({ days: 91, price: t.price }).discount, 0.05, 1e-9);
  });
});

describe('trading models', () => {
  it('position size', () => {
    const p = F.positionSize({ account: 50000, riskPct: 1, entry: 100, stop: 95, target: 115 });
    expect(p.riskAmount).toBe(500);
    expect(p.units).toBe(100);
    expect(p.rr).toBe(3);
    near(p.breakevenWinRate!, 0.25, 1e-9);
  });
  it('normal CDF', () => {
    near(F.normCdf(0), 0.5, 1e-7);
    near(F.normCdf(1.96), 0.975, 1e-4);
    near(F.normCdf(-1), 0.158655, 1e-6);
  });
  it('Black–Scholes textbook case (Hull)', () => {
    const o = F.blackScholes({ spot: 42, strike: 40, years: 0.5, vol: 0.2, rate: 0.1 });
    near(o.call, 4.76, 0.01);
    near(o.put, 0.81, 0.01);
  });
  it('put–call parity holds with dividends', () => {
    const p = { spot: 100, strike: 105, years: 1, vol: 0.25, rate: 0.04, q: 0.02 };
    const o = F.blackScholes(p);
    near(o.call - o.put, 100 * Math.exp(-0.02) - 105 * Math.exp(-0.04), 1e-6);
    near(o.callDelta - o.putDelta, Math.exp(-0.02), 1e-9);
  });
  it('expired option is intrinsic value', () => expect(F.blackScholes({ spot: 50, strike: 40, years: 0, vol: 0.2, rate: 0.05 }).call).toBe(10));
});

describe('retirement drawdown', () => {
  it('depletes when withdrawals outrun returns', () => {
    const r = F.retirementDrawdown({ start: 500000, annualWithdrawal: 50000, annualReturn: 0.03, inflation: 0.03, years: 30 });
    expect(r.depletedYear).not.toBeNull();
    expect(r.depletedYear!).toBeLessThan(15);
  });
  it('survives at a low withdrawal rate', () => {
    expect(F.retirementDrawdown({ start: 1e6, annualWithdrawal: 30000, annualReturn: 0.05, inflation: 0.025, years: 30 }).depletedYear).toBeNull();
  });
});

describe('statistics', () => {
  it('correlation of identical and opposite series', () => {
    near(F.correlation([1, 2, 3, 4], [2, 4, 6, 8]), 1, 1e-12);
    near(F.correlation([1, 2, 3, 4], [8, 6, 4, 2]), -1, 1e-12);
  });
  it('aligned changes only use shared dates', () => {
    const a: F.Obs[] = [['2024-01-01', 100], ['2024-01-02', 110], ['2024-01-03', 121]];
    const b: F.Obs[] = [['2024-01-01', 4], ['2024-01-03', 4.5]];
    const r = F.alignedChanges(a, b, 'pct', 'diff', 10);
    expect(r.x.length).toBe(1);
    near(r.x[0], 0.21, 1e-12);
    near(r.y[0], 0.5, 1e-12);
  });
  it('drawdown', () => {
    const d = F.drawdowns([['a', 100], ['b', 120], ['c', 90], ['d', 108]]);
    near(d.max, -0.25, 1e-12);
    expect(d.maxDate).toBe('c');
    near(d.current, -0.1, 1e-12);
  });
  it('rebase and period change', () => {
    const obs: F.Obs[] = [['2023-12-29', 50], ['2024-01-02', 60], ['2024-06-28', 75], ['2024-07-01', 78]];
    expect(F.rebase(obs, '2024-01-01')[0][1]).toBe(100);
    near(F.periodChange(obs, 'YTD')!, 78 / 50 - 1, 1e-12);
    near(F.periodChange(obs, '1D')!, 78 / 75 - 1, 1e-12);
    near(F.periodChange(obs, '1D', 'diff')!, 3, 1e-12);
  });
  it('SMA, EMA, RSI', () => {
    expect(F.sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    const e = F.ema([1, 2, 3, 4, 5], 3);
    expect(e[2]).toBe(2);
    near(e[4]!, 4, 1e-12);
    const up = F.rsi(Array.from({ length: 30 }, (_, i) => i), 14);
    expect(up[20]).toBe(100);
    const flat = F.rsi([1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2], 14);
    near(flat[19]!, 50, 8);
  });
});

describe('backtest', () => {
  const dates = ['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04'];
  const a: F.Obs[] = dates.map((d, i) => [d, 100 * 1.1 ** i]);
  const b: F.Obs[] = dates.map((d) => [d, 50]);
  it('single asset tracks the asset', () => near(F.backtest([{ obs: a, weight: 1 }])!.totalReturn, 1.1 ** 3 - 1, 1e-12));
  it('50/50 without rebalancing', () => near(F.backtest([{ obs: a, weight: 1 }, { obs: b, weight: 1 }])!.totalReturn, (1.1 ** 3 - 1) / 2, 1e-12));
  it('rebalancing changes the path', () => {
    const r = F.backtest([{ obs: a, weight: 1 }, { obs: b, weight: 1 }], 1)!;
    expect(r.rebalances).toBe(2);
    near(r.totalReturn, 1.05 ** 3 - 1, 1e-12);
  });
});

describe('calendar rules', () => {
  it('first Friday', () => {
    expect(F.firstFriday(2026, 12)).toBe('2026-12-04');
    expect(F.firstFriday(2027, 1)).toBe('2027-01-01');
  });
  it('thursdays', () => expect(F.thursdays('2026-12-04', 2)).toEqual(['2026-12-10', '2026-12-17']));
});
