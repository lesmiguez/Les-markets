import { useMemo } from 'react';
import { Panel, Gate, Src } from '../../ui';
import type { Live } from '../../core/data';
import { nyseHolidays, type MarketSnapshot, type Series } from '../../sources/finance';
import { firstFriday, thursdays } from '../../core/fin-math';
import { TimingTag, periodLabel } from './parts';

type Snap = Live<MarketSnapshot>;
type Kind = 'rule' | 'published' | 'holiday';
interface Ev { date: string; what: string; note?: string; kind: Kind }

/**
 * Federal Open Market Committee decision days as published by the Federal Reserve.
 * Only the calendar year this build was verified against is listed; later years are
 * deliberately absent rather than guessed.
 */
const FOMC: Record<number, string[]> = { 2026: ['2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09'] };

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const show = (iso: string) => `${DOW[new Date(iso + 'T00:00:00Z').getUTCDay()]} ${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8)}`;
const localIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Everything that can be scheduled from rules alone for the next ~10 weeks. */
export function upcoming(today: string, days = 70): Ev[] {
  const end = new Date(Date.parse(today + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10);
  const y = +today.slice(0, 4);
  const hol = new Map([...nyseHolidays(y), ...nyseHolidays(y + 1)]);
  const ev: Ev[] = [];
  for (const [d, n] of hol) ev.push({ date: d, what: `US markets closed — ${n}`, kind: 'holiday' });
  for (let k = 0; k < 4; k++) {
    const m0 = +today.slice(5, 7) - 1 + k;
    const d = firstFriday(y + Math.floor(m0 / 12), (m0 % 12) + 1);
    ev.push({ date: d, what: 'Jobs report (Employment Situation) — usual day', note: hol.has(d) ? 'First Friday is a market holiday; the release moves.' : 'First Friday by convention, 08:30 ET. BLS moves it some months — check bls.gov.', kind: 'rule' });
  }
  for (const d of thursdays(today, 10)) ev.push({ date: d, what: 'Weekly jobless claims — usual day', note: hol.has(d) ? 'Thursday is a holiday; normally released a day early.' : 'Thursdays, 08:30 ET.', kind: 'rule' });
  for (const yr of [y, y + 1]) for (const d of FOMC[yr] ?? []) ev.push({ date: d, what: 'FOMC rate decision', note: 'Second day of the meeting, statement 14:00 ET. Date as published by the Federal Reserve when this build was made — confirm at federalreserve.gov.', kind: 'published' });
  return ev.filter((e) => e.date >= today && e.date <= end).sort((a, b) => a.date.localeCompare(b.date) || a.what.localeCompare(b.what));
}

const WATCHED = ['PAYEMS', 'UNRATE', 'CPIAUCSL', 'PCEPILFE', 'RSAFS', 'INDPRO', 'HOUST', 'JTSJOL', 'UMCSENT', 'A191RL1Q225SBEA', 'ICSA', 'CSUSHPINSA'];
/** Usual publication lag after the period ends — a description of each agency's habit, not a schedule. */
const LAG: Record<string, string> = {
  PAYEMS: 'about 1 week', UNRATE: 'about 1 week', CPIAUCSL: 'about 2 weeks', PCEPILFE: 'about 4 weeks', RSAFS: 'about 2 weeks', INDPRO: 'about 2 weeks',
  HOUST: 'about 3 weeks', JTSJOL: 'about 5 weeks', UMCSENT: 'same month', A191RL1Q225SBEA: 'about 4 weeks', ICSA: '5 days', CSUSHPINSA: 'about 8 weeks',
};
function nextPeriod(s: Series): string {
  const d = s.obs[s.obs.length - 1][0];
  const y = +d.slice(0, 4), m = +d.slice(5, 7);
  if (s.freq === 'M') return `${MON[m % 12]} ${m === 12 ? y + 1 : y}`;
  if (s.freq === 'Q') { const q = Math.floor((m - 1) / 3) + 2; return q > 4 ? `Q1 ${y + 1}` : `Q${q} ${y}`; }
  if (s.freq === 'W') return `week of ${show(new Date(Date.parse(d + 'T00:00:00Z') + 7 * 86400_000).toISOString().slice(0, 10)).slice(4)}`;
  return 'next business day';
}

/** Keyless calendar: rule-derived dates, plus what each indicator last reported and which period comes next. */
export function Schedule({ snap }: { snap: Snap }) {
  const today = localIso();
  const ev = useMemo(() => upcoming(today), [today]);
  const fomcKnown = FOMC[+today.slice(0, 4) + 1] !== undefined;
  return (
    <>
      <Panel title="Coming up — from calendar rules" code="CL-00" className="m6 l6" actions={<TimingTag k="eod" label="Rule-based" />}>
        <div>
          {ev.slice(0, 16).map((e) => (
            <div key={e.date + e.what} className="fin-sched">
              <span className="d">{show(e.date)}</span>
              <span className="w">{e.what}{e.note && <small>{e.note}</small>}</span>
              <span className={`tag ${e.kind === 'holiday' ? 'warn' : e.kind === 'published' ? 'blue' : ''}`}>{e.kind === 'holiday' ? 'CLOSED' : e.kind === 'published' ? 'PUBLISHED' : 'USUAL DAY'}</span>
            </div>
          ))}
        </div>
        <div className="src" style={{ marginTop: 8 }}>
          Worked out on this device from fixed rules — no feed is involved. "Usual day" is the convention, not a confirmed date; agencies reschedule, especially around holidays and shutdowns. Early market closes are not listed.{!fomcKnown && ` FOMC dates for ${+today.slice(0, 4) + 1} are not included because they were not verified for this build.`}
        </div>
      </Panel>
      <Panel title="Indicators — last reading and next period" code="CL-0R" of={snap} className="m6 l6" flush actions={<TimingTag k="eod" label="Periodic" />}>
        <Gate of={snap}>
          {(d) => (
            <div className="scroll-x">
              <table className="tbl fin-tbl">
                <thead><tr><th>Indicator</th><th>Latest covers</th><th>Next period</th><th>Usual lag</th></tr></thead>
                <tbody>
                  {WATCHED.map((id) => d.series[id]).filter((s): s is Series => !!s && s.obs.length > 0).map((s) => (
                    <tr key={s.id}>
                      <td className="fin-name" title={s.name}>{s.name.replace(/ \(.*/, '')}</td>
                      <td>{periodLabel(s, s.obs[s.obs.length - 1][0])}</td>
                      <td>{nextPeriod(s)}</td>
                      <td className="faint">{LAG[s.id] ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Gate>
        <div className="pad">
          <div className="src">"Latest covers" is the most recent period in the snapshot. "Usual lag" is how long after a period ends the agency normally publishes — a habit, not a promise, so no exact release date is shown.</div>
          <Src of={snap} />
        </div>
      </Panel>
    </>
  );
}
