#!/usr/bin/env node
/**
 * NEXUS market snapshot job.
 *
 * FRED does not send CORS headers, so a browser cannot read it directly.
 * This script runs on a schedule (GitHub Actions) or by hand, downloads the
 * public "graph" CSV for each series and writes public/data/markets.json,
 * which the app reads as a static file.
 *
 *   node scripts/snapshot.mjs            (NODE_USE_ENV_PROXY=1 behind a proxy)
 *
 * Optional: FRED_API_KEY adds the upcoming release calendar. The key is read
 * from the environment only and is never written to the output.
 *
 * Values are copied as published. A series that fails keeps its previous
 * data and the failure is recorded in `errors`.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../public/data/markets.json');

/** [id, name, unit, freq, group] */
const SERIES = [
  ['SP500', 'S&P 500', 'index', 'D', 'index'],
  ['NASDAQCOM', 'Nasdaq Composite', 'index', 'D', 'index'],
  ['DJIA', 'Dow Jones Industrial Average', 'index', 'D', 'index'],
  ['VIXCLS', 'CBOE Volatility Index (VIX)', 'index', 'D', 'index'],
  ['DGS1MO', 'Treasury 1-Month', '%', 'D', 'yield'],
  ['DGS3MO', 'Treasury 3-Month', '%', 'D', 'yield'],
  ['DGS6MO', 'Treasury 6-Month', '%', 'D', 'yield'],
  ['DGS1', 'Treasury 1-Year', '%', 'D', 'yield'],
  ['DGS2', 'Treasury 2-Year', '%', 'D', 'yield'],
  ['DGS5', 'Treasury 5-Year', '%', 'D', 'yield'],
  ['DGS7', 'Treasury 7-Year', '%', 'D', 'yield'],
  ['DGS10', 'Treasury 10-Year', '%', 'D', 'yield'],
  ['DGS20', 'Treasury 20-Year', '%', 'D', 'yield'],
  ['DGS30', 'Treasury 30-Year', '%', 'D', 'yield'],
  ['T10Y2Y', '10-Year minus 2-Year', '%', 'D', 'yield'],
  ['T10Y3M', '10-Year minus 3-Month', '%', 'D', 'yield'],
  ['DFF', 'Effective Federal Funds Rate', '%', 'D', 'yield'],
  ['BAMLH0A0HYM2', 'ICE BofA US High Yield OAS', '%', 'D', 'credit'],
  ['DCOILWTICO', 'Crude Oil — WTI (Cushing)', '$/bbl', 'D', 'commodity'],
  ['DCOILBRENTEU', 'Crude Oil — Brent (Europe)', '$/bbl', 'D', 'commodity'],
  ['DHHNGSP', 'Natural Gas — Henry Hub spot', '$/MMBtu', 'D', 'commodity'],
  ['GASREGW', 'US Regular Gasoline (retail)', '$/gal', 'W', 'commodity'],
  ['DTWEXBGS', 'Nominal Broad US Dollar Index', 'index', 'D', 'fx'],
  ['DEXUSEU', 'USD per EUR', 'USD', 'D', 'fx'],
  ['DEXJPUS', 'JPY per USD', 'JPY', 'D', 'fx'],
  ['UNRATE', 'Unemployment Rate', '%', 'M', 'macro'],
  ['CPIAUCSL', 'CPI — All Urban Consumers (SA)', 'index', 'M', 'macro'],
  ['PCEPILFE', 'Core PCE Price Index', 'index', 'M', 'macro'],
  ['PAYEMS', 'Nonfarm Payrolls', 'thousands', 'M', 'macro'],
  ['ICSA', 'Initial Jobless Claims (SA)', 'claims', 'W', 'macro'],
  ['UMCSENT', 'Consumer Sentiment (U. Michigan)', 'index', 'M', 'macro'],
  ['MORTGAGE30US', '30-Year Fixed Mortgage Rate', '%', 'W', 'macro'],
  ['A191RL1Q225SBEA', 'Real GDP growth (QoQ, annualised)', '%', 'Q', 'macro'],  // ── Added for the analytics, models and portfolio workspaces ──
  ['NASDAQ100', 'Nasdaq-100', 'index', 'D', 'index'],
  ['DFII10', 'Treasury 10-Year real yield (TIPS)', '%', 'D', 'yield'],
  ['T10YIE', '10-Year breakeven inflation', '%', 'D', 'yield'],
  ['T5YIE', '5-Year breakeven inflation', '%', 'D', 'yield'],
  ['SOFR', 'Secured Overnight Financing Rate', '%', 'D', 'yield'],
  ['BAMLC0A0CM', 'ICE BofA US Corporate (IG) OAS', '%', 'D', 'credit'],
  ['DDFUELUSGULF', 'Diesel — US Gulf Coast ULSD', '$/gal', 'D', 'commodity'],
  ['DJFUELUSGULF', 'Jet fuel — US Gulf Coast', '$/gal', 'D', 'commodity'],
  ['DPROPANEMBTX', 'Propane — Mont Belvieu', '$/gal', 'D', 'commodity'],
  ['PCOPPUSDM', 'Copper (global price, monthly)', '$/t', 'M', 'commodity'],
  ['PALUMUSDM', 'Aluminum (global price, monthly)', '$/t', 'M', 'commodity'],
  ['PWHEAMTUSDM', 'Wheat (global price, monthly)', '$/t', 'M', 'commodity'],
  ['PMAIZMTUSDM', 'Corn (global price, monthly)', '$/t', 'M', 'commodity'],
  ['DEXUSUK', 'USD per GBP', 'USD', 'D', 'fx'],
  ['DEXCAUS', 'CAD per USD', 'FX', 'D', 'fx'],
  ['DEXCHUS', 'CNY per USD', 'FX', 'D', 'fx'],
  ['DEXMXUS', 'MXN per USD', 'FX', 'D', 'fx'],
  ['DEXSZUS', 'CHF per USD', 'FX', 'D', 'fx'],
  ['DEXUSAL', 'USD per AUD', 'USD', 'D', 'fx'],
  ['WALCL', 'Fed balance sheet — total assets', '$M', 'W', 'macro'],
  ['CCSA', 'Continued Jobless Claims (SA)', 'claims', 'W', 'macro'],
  ['MORTGAGE15US', '15-Year Fixed Mortgage Rate', '%', 'W', 'macro'],
  ['M2SL', 'M2 money stock', '$B', 'M', 'macro'],
  ['CPILFESL', 'Core CPI (ex food & energy, SA)', 'index', 'M', 'macro'],
  ['PCEPI', 'PCE Price Index', 'index', 'M', 'macro'],
  ['INDPRO', 'Industrial Production Index', 'index', 'M', 'macro'],
  ['RSAFS', 'Retail & Food Services Sales', '$M', 'M', 'macro'],
  ['HOUST', 'Housing Starts (SAAR)', 'thousands', 'M', 'macro'],
  ['CSUSHPINSA', 'Case-Shiller US Home Price Index', 'index', 'M', 'macro'],
  ['JTSJOL', 'Job Openings (JOLTS)', 'thousands', 'M', 'macro'],
  ['CIVPART', 'Labor Force Participation Rate', '%', 'M', 'macro'],
  ['FEDFUNDS', 'Federal Funds Rate (monthly avg)', '%', 'M', 'macro'],
  // Long monthly history for the yield-curve replay and recession shading.
  ['GS3M', 'Treasury 3-Month (monthly avg)', '%', 'M', 'curve', 37],
  ['GS1', 'Treasury 1-Year (monthly avg)', '%', 'M', 'curve', 37],
  ['GS2', 'Treasury 2-Year (monthly avg)', '%', 'M', 'curve', 37],
  ['GS5', 'Treasury 5-Year (monthly avg)', '%', 'M', 'curve', 37],
  ['GS10', 'Treasury 10-Year (monthly avg)', '%', 'M', 'curve', 37],
  ['GS30', 'Treasury 30-Year (monthly avg)', '%', 'M', 'curve', 37],
  ['USREC', 'NBER recession indicator', 'flag', 'M', 'curve', 37],
];

const YEARS = { D: 2, W: 2, M: 6, Q: 6 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (d) => d.toISOString().slice(0, 10);
const UA = 'nexus-snapshot/1.0 (personal dashboard; scheduled job)';

function viaCurl(url) {
  return new Promise((res, rej) => {
    execFile('curl', ['-sS', '--fail', '--http1.1', '-m', '40', '-A', UA, url], { maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => (err ? rej(new Error(`curl: ${err.message.split('\n')[0]}`)) : res(stdout)));
  });
}

async function viaFetch(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

let preferCurl = false;
async function get(url) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(1500 * 2 ** (attempt - 1));
    const order = preferCurl ? [viaCurl, viaFetch] : [viaFetch, viaCurl];
    for (const fn of order) {
      try {
        const text = await fn(url);
        if (fn === viaCurl) preferCurl = true;
        return text;
      } catch (e) {
        last = e;
      }
    }
  }
  throw last ?? new Error('request failed');
}

function parseCsv(text, id) {
  const lines = text.trim().split(/\r?\n/);
  const head = lines[0]?.split(',') ?? [];
  if (head.length < 2 || !/date/i.test(head[0])) throw new Error('unexpected response (not a FRED CSV)');
  if (head[1].trim() !== id) throw new Error(`CSV column is ${head[1]}, expected ${id}`);
  const obs = [];
  for (const line of lines.slice(1)) {
    const [date, raw] = line.split(',');
    const v = Number(raw);
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || raw === undefined || raw.trim() === '' || raw.trim() === '.' || !Number.isFinite(v)) continue;
    obs.push([date, v]);
  }
  if (!obs.length) throw new Error('no observations');
  return obs;
}

async function calendar(key) {
  const today = iso(new Date());
  const end = iso(new Date(Date.now() + 45 * 86400_000));
  const url = `https://api.stlouisfed.org/fred/releases/dates?api_key=${key}&file_type=json&include_release_dates_with_no_data=true&realtime_start=${today}&realtime_end=${end}&sort_order=asc&limit=1000`;
  const j = JSON.parse(await get(url));
  const seen = new Set();
  return (j.release_dates ?? [])
    .filter((r) => r.date >= today)
    .map((r) => ({ date: r.date, name: r.release_name }))
    .filter((r) => !seen.has(r.date + r.name) && seen.add(r.date + r.name));
}

let previous = null;
if (existsSync(OUT)) {
  try {
    previous = JSON.parse(readFileSync(OUT, 'utf8'));
  } catch {
    previous = null;
  }
}

const series = {};
const errors = [];
let fresh = 0;
for (const [id, name, unit, freq, group, years] of SERIES) {
  const start = new Date();
  start.setUTCFullYear(start.getUTCFullYear() - (years ?? YEARS[freq]));
  try {
    const obs = parseCsv(await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${iso(start)}`), id);
    series[id] = { id, name, unit, freq, group, obs };
    fresh++;
    console.log(`ok    ${id.padEnd(16)} ${String(obs.length).padStart(4)} obs  last ${obs.at(-1)[0]} = ${obs.at(-1)[1]}`);
  } catch (e) {
    const kept = previous?.series?.[id];
    if (kept) series[id] = kept;
    errors.push(`${id}: ${e.message}${kept ? ' (kept previous data)' : ''}`);
    console.error(`FAIL  ${id.padEnd(16)} ${e.message}${kept ? ' — kept previous' : ''}`);
  }
  await sleep(300);
}

// Orbital elements: the app reads CelesTrak directly; these copies are its fallback
// when CelesTrak is unreachable or has rate-limited the visitor's address.
for (const group of ['visual', 'stations']) {
  try {
    const text = await get(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=json`);
    const rows = JSON.parse(text);
    if (!Array.isArray(rows) || !rows.length || !rows[0].NORAD_CAT_ID) throw new Error('unexpected payload');
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(resolve(dirname(OUT), `orbits-${group}.json`), JSON.stringify(rows));
    console.log(`ok    orbits-${group.padEnd(9)} ${rows.length} objects`);
  } catch (e) {
    console.error(`FAIL  orbits-${group.padEnd(9)} ${e.message} — kept previous if present`);
  }
}

// Nuclear power reactors: positions and status from the open GeoNuclearData set (ODbL).
// Optional; a failure leaves the previous file in place. (The NRC daily power-status file
// answers scripts with an HTML redirect, so live power levels are not included.)
try {
  const all = JSON.parse(await get('https://raw.githubusercontent.com/cristianst85/GeoNuclearData/master/data/json/denormalized/nuclear_power_plants.json'));
  const KEEP = { Operational: 'op', 'Under Construction': 'build', 'Suspended Operation': 'paused', Shutdown: 'shut' };
  const plants = all
    .filter((x) => Number.isFinite(x.Latitude) && Number.isFinite(x.Longitude) && KEEP[x.Status])
    .map((x) => ({ n: x.Name, cc: x.CountryCode, la: +x.Latitude.toFixed(3), lo: +x.Longitude.toFixed(3), s: KEEP[x.Status], t: x.ReactorType ?? null, mw: x.Capacity ?? null }));
  if (plants.length < 300) throw new Error('unexpected payload');
  const updated = all.map((x) => x.LastUpdatedAt ?? '').sort().pop().slice(0, 10);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(resolve(dirname(OUT), 'nuclear.json'), JSON.stringify({ generated: Date.now(), datasetUpdated: updated, plants }));
  console.log(`ok    nuclear-sites    ${plants.length} reactors (dataset ${updated})`);
} catch (e) {
  console.error(`FAIL  nuclear-sites    ${e.message} — kept previous if present`);
}

if (!Object.keys(series).length) {
  console.error('No series could be loaded; leaving the existing snapshot untouched.');
  process.exit(1);
}

const out = { generated: Date.now(), source: 'FRED, Federal Reserve Bank of St. Louis (fred.stlouisfed.org)', series };
if (process.env.FRED_API_KEY) {
  try {
    out.calendar = await calendar(process.env.FRED_API_KEY);
    console.log(`ok    calendar         ${out.calendar.length} releases`);
  } catch (e) {
    if (previous?.calendar) out.calendar = previous.calendar;
    errors.push(`calendar: ${String(e.message).replace(process.env.FRED_API_KEY, '***')}`);
  }
}
// U.S. Treasury Fiscal Data (keyless). Optional: a failure only omits the block.
try {
  const j = JSON.parse(await get('https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny?sort=-record_date&page[size]=400&fields=record_date,tot_pub_debt_out_amt,debt_held_public_amt,intragov_hold_amt'));
  const rows = (j.data ?? []).map((r) => [r.record_date, Number(r.tot_pub_debt_out_amt), Number(r.debt_held_public_amt), Number(r.intragov_hold_amt)]).filter((r) => /^\d{4}-\d\d-\d\d$/.test(r[0]) && Number.isFinite(r[1])).reverse();
  if (!rows.length) throw new Error('no rows');
  out.treasury = { source: 'U.S. Treasury Fiscal Data — Debt to the Penny', debt: rows };
  console.log(`ok    treasury-debt    ${rows.length} days  last ${rows.at(-1)[0]}`);
} catch (e) {
  if (previous?.treasury) out.treasury = previous.treasury;
  console.error(`FAIL  treasury-debt    ${e.message}${previous?.treasury ? ' — kept previous' : ' — omitted'}`);
}
if (errors.length) out.errors = errors;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out));
console.log(`\nWrote ${OUT}\n${Object.keys(series).length}/${SERIES.length} series (${fresh} refreshed), ${errors.length} error(s), ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
