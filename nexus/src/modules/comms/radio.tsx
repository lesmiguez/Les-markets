import { useEffect, useMemo, useRef, useState } from 'react';
import { ALL_FREQS, CTCSS, GROUND_AIR, HAM_BANDS, MORSE, OFFSETS, PHONETIC, PROSIGNS, PROWORDS, Q_CODES, RST, TEMPLATES, fromMorse, toMorse } from './data';
import { Icon, NumInput, Panel, Seg, copyText } from '../../ui';

const SERVICES = ['All', 'GMRS', 'MURS', 'NOAA', 'Ham', 'Marine', 'Other'] as const;
type Service = (typeof SERVICES)[number];
const inService = (svc: string, s: Service) =>
  s === 'All' || (s === 'GMRS' && svc.startsWith('GMRS')) || (s === 'MURS' && svc === 'MURS') || (s === 'NOAA' && svc === 'NOAA WX') || (s === 'Ham' && svc.startsWith('Ham')) || (s === 'Marine' && svc.startsWith('Marine')) ||
  (s === 'Other' && !/^(GMRS|MURS|NOAA|Ham|Marine)/.test(svc));

function Frequencies() {
  const [q, setQ] = useState('');
  const [svc, setSvc] = useState<Service>('All');
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return ALL_FREQS.filter((f) => inService(f.svc, svc) && (!t || `${f.svc} ${f.ch} ${f.mhz.toFixed(4)} ${f.note}`.toLowerCase().includes(t)));
  }, [q, svc]);
  return (
    <Panel title="Frequency reference" code="COM-R1" className="m6 l8" flush expandable>
      <div className="pad col" style={{ borderBottom: '1px solid var(--line)' }}>
        <input className="inp" value={q} placeholder="Search channel, frequency or use (e.g. 462.675, calling, WX)" aria-label="Search frequencies" onChange={(e) => setQ(e.target.value)} />
        <div className="scroll-x"><Seg value={svc} options={SERVICES} onChange={setSvc} label="Service" /></div>
      </div>
      <div className="scroll-x scroll-y" style={{ maxHeight: 440 }}>
        <table className="tbl">
          <thead><tr><th>Service</th><th>Ch</th><th className="r">MHz</th><th>Power limit</th><th>Mode / BW</th><th>Use</th></tr></thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.svc + f.ch + f.mhz} className="click" onClick={() => copyText(f.mhz.toFixed(4), `${f.mhz.toFixed(4)} MHz copied`)}>
                <td className="dim">{f.svc}</td><td>{f.ch}</td><td className="r ac">{f.mhz.toFixed(4)}</td><td>{f.power}</td><td className="faint">{f.bw}</td><td className="cm-wrap">{f.note}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="faint">No frequency matches “{q}”.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="pad src">US allocations. GMRS requires an FCC licence (no exam, covers your family); FRS and MURS are licence-free; amateur bands require the appropriate licence. Anyone may use any frequency to call for help in a genuine emergency involving immediate safety of life. Tap a row to copy.</div>
    </Panel>
  );
}

function Calculators() {
  const [f, setF] = useState<number | null>(146.52);
  const [dbm, setDbm] = useState<number | null>(37);
  const [swr, setSwr] = useState<number | null>(1.5);
  const lam = f && f > 0 ? 299.792458 / f : null;
  const watts = dbm !== null ? 10 ** (dbm / 10) / 1000 : null;
  const rho = swr !== null && swr >= 1 ? (swr - 1) / (swr + 1) : null;
  const fmtLen = (m: number | null) => (m === null ? '—' : m >= 1 ? `${m.toFixed(2)} m · ${(m * 3.28084).toFixed(2)} ft` : `${(m * 100).toFixed(1)} cm · ${(m * 39.3701).toFixed(1)} in`);
  const fmtW = (w: number | null) => (w === null ? '—' : w >= 1 ? `${+w.toPrecision(4)} W` : w >= 1e-3 ? `${+(w * 1e3).toPrecision(4)} mW` : `${+(w * 1e6).toPrecision(4)} µW`);
  return (
    <Panel title="RF calculators" code="COM-R2" className="m6 l4">
      <div className="col">
        <label className="field"><span>Frequency (MHz)</span><NumInput value={f} onChange={setF} min={0} /></label>
        <dl className="kv">
          <dt>Wavelength</dt><dd>{fmtLen(lam)}</dd>
          <dt>¼-wave vertical</dt><dd>{f && f > 0 ? fmtLen((234 / f) * 0.3048) : '—'}</dd>
          <dt>½-wave dipole</dt><dd>{f && f > 0 ? fmtLen((468 / f) * 0.3048) : '—'}</dd>
          <dt>Each dipole leg</dt><dd>{f && f > 0 ? fmtLen((234 / f) * 0.3048) : '—'}</dd>
          <dt>⅝-wave vertical</dt><dd>{f && f > 0 ? fmtLen((585 / f) * 0.3048) : '—'}</dd>
        </dl>
        <div className="src">λ = 299.792 / f. Antenna lengths use the usual wire formulas 234/f, 468/f and 585/f feet (about 5% shorter than free space); trim to resonance.</div>
        <hr className="hr" style={{ margin: 0 }} />
        <div className="fields">
          <label className="field"><span>Power (dBm)</span><NumInput value={dbm} onChange={setDbm} /></label>
          <label className="field"><span>Power (watts)</span><NumInput value={watts !== null ? +watts.toPrecision(5) : null} min={0} onChange={(w) => setDbm(w && w > 0 ? +(10 * Math.log10(w * 1000)).toFixed(2) : null)} /></label>
        </div>
        <div className="src mono">{dbm !== null ? `${dbm} dBm = ${fmtW(watts)} = ${(dbm - 30).toFixed(1)} dBW` : 'Enter a power level'}</div>
        <hr className="hr" style={{ margin: 0 }} />
        <label className="field"><span>SWR (x : 1)</span><NumInput value={swr} onChange={setSwr} min={1} step={0.1} /></label>
        <dl className="kv">
          <dt>Reflected power</dt><dd>{rho !== null ? (rho * rho * 100).toFixed(1) + ' %' : '—'}</dd>
          <dt>Return loss</dt><dd>{rho !== null ? (rho === 0 ? '∞' : (-20 * Math.log10(rho)).toFixed(1)) + ' dB' : '—'}</dd>
          <dt>Mismatch loss</dt><dd>{rho !== null ? (-10 * Math.log10(1 - rho * rho)).toFixed(2) + ' dB' : '—'}</dd>
        </dl>
      </div>
    </Panel>
  );
}

export function RadioTab() {
  return (
    <div className="deck">
      <Frequencies />
      <Calculators />
      <Panel title="US amateur bands" code="COM-R3" className="m6 l7" flush>
        <div className="scroll-x">
          <table className="tbl">
            <thead><tr><th>Band</th><th>Range</th><th>Typical use</th><th>Access</th></tr></thead>
            <tbody>{HAM_BANDS.map((b) => (<tr key={b.band}><td className="ac">{b.band}</td><td>{b.range}</td><td className="cm-wrap">{b.use}</td><td className="cm-wrap faint">{b.notes}</td></tr>))}</tbody>
          </table>
        </div>
        <div className="pad src">Overview only. Sub-band mode and licence-class limits are set by FCC Part 97 §97.301–305; consult the current ARRL band chart before operating.</div>
      </Panel>
      <div className="stack m6 l5">
        <Panel title="Repeater offsets" code="COM-R4" flush>
          <table className="tbl">
            <thead><tr><th>Band</th><th>Offset</th><th>Note</th></tr></thead>
            <tbody>{OFFSETS.map((o) => (<tr key={o.band}><td className="ac">{o.band}</td><td className="cm-wrap">{o.offset}</td><td className="cm-wrap faint">{o.note}</td></tr>))}</tbody>
          </table>
        </Panel>
        <Panel title="CTCSS tones (Hz)" code="COM-R5">
          <div className="cm-tones">{CTCSS.map((t) => <span key={t.hz} className={t.std ? '' : 'faint'}>{t.hz.toFixed(1)}</span>)}</div>
          <div className="src" style={{ marginTop: 6 }}>50 common tones; dimmed entries are outside the original 38-tone EIA set. “Privacy code” numbers on FRS/GMRS handhelds map to these tones but numbering differs between manufacturers — match the Hz value, not the code.</div>
        </Panel>
      </div>
    </div>
  );
}

// ── Offline procedure reference ──────────────────────────────

function useMorsePlayer() {
  const ctx = useRef<AudioContext | null>(null);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = () => {
    clearTimeout(timer.current);
    void ctx.current?.close().catch(() => undefined);
    ctx.current = null;
    setPlaying(false);
  };
  useEffect(() => stop, []); // eslint-disable-line
  const play = (code: string, wpm: number, hz = 620) => {
    stop();
    const AC = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AC || !code) return;
    const ac: AudioContext = new AC();
    ctx.current = ac;
    const unit = 1.2 / wpm;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.frequency.value = hz;
    gain.gain.value = 0;
    osc.connect(gain).connect(ac.destination);
    let t = ac.currentTime + 0.08;
    const tone = (len: number) => {
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.25, t + 0.005);
      gain.gain.setValueAtTime(0.25, t + len - 0.005);
      gain.gain.linearRampToValueAtTime(0, t + len);
      t += len + unit;
    };
    for (const c of code) {
      if (c === '.') tone(unit);
      else if (c === '-') tone(unit * 3);
      else if (c === ' ') t += unit * 2;
      else if (c === '/') t += unit * 2;
    }
    osc.start();
    osc.stop(t + 0.05);
    setPlaying(true);
    timer.current = setTimeout(stop, (t - ac.currentTime) * 1000 + 150);
  };
  return { play, stop, playing };
}

function MorsePanel() {
  const [text, setText] = useState('SOS');
  const [wpm, setWpm] = useState<'10' | '15' | '20' | '25'>('15');
  const isCode = /^[\s.\-/·•–—_]+$/.test(text) && /[.\-]/.test(text);
  const code = isCode ? text.trim() : toMorse(text);
  const { play, stop, playing } = useMorsePlayer();
  return (
    <Panel title="Morse code" code="COM-F2" className="m6 l6">
      <div className="col">
        <label className="field"><span>Text or Morse (use . - and / between words)</span>
          <input className="inp" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message" />
        </label>
        <div className="cm-morse" aria-live="polite">{isCode ? fromMorse(text) || '—' : code || '—'}</div>
        <div className="row wrap">
          <Seg value={wpm} options={[{ v: '10', l: '10 wpm' }, { v: '15', l: '15' }, { v: '20', l: '20' }, { v: '25', l: '25' }]} onChange={setWpm} label="Speed" />
          <button className="btn sm pri" disabled={!code} onClick={() => (playing ? stop() : play(code, +wpm))}><Icon name={playing ? 'pause' : 'play'} size={12} />{playing ? 'Stop' : 'Play audio'}</button>
          <button className="btn sm" disabled={!code} onClick={() => copyText(isCode ? fromMorse(text) : code)}><Icon name="copy" size={12} />Copy</button>
        </div>
        <div className="cm-grid mono">
          {Object.entries(MORSE).map(([c, m]) => (<span key={c}><b>{c}</b>{m.replace(/\./g, '·').replace(/-/g, '−')}</span>))}
        </div>
        <div className="src">Timing: dah = 3 dits · gap between elements 1 dit · between letters 3 · between words 7. Audio is generated on-device (PARIS standard: dit = 1.2 / WPM seconds).</div>
      </div>
    </Panel>
  );
}

function PhoneticPanel() {
  const [text, setText] = useState('');
  const map = useMemo(() => new Map(PHONETIC.map(([c, w]) => [c, w])), []);
  const spelled = [...text.toUpperCase()].map((c) => (c === ' ' ? '·' : map.get(c) ?? c)).join(' ');
  return (
    <Panel title="Phonetic alphabet" code="COM-F1" className="m6 l6">
      <div className="col">
        <input className="inp" value={text} placeholder="Spell a callsign or word (e.g. WRXY123)" aria-label="Text to spell" onChange={(e) => setText(e.target.value)} />
        {text && <div className="cm-morse" style={{ letterSpacing: 0 }}>{spelled}</div>}
        <div className="cm-grid cm-ph">
          {PHONETIC.map(([c, w, p]) => (<span key={c} title={p}><b>{c}</b>{w}<em>{p}</em></span>))}
        </div>
        <div className="src">ICAO / NATO spelling alphabet with standard pronunciations (stressed syllable in capitals).</div>
      </div>
    </Panel>
  );
}

const Pairs = ({ rows }: { rows: [string, string][] }) => (
  <table className="tbl"><tbody>{rows.map(([a, b]) => (<tr key={a}><td className="ac" style={{ width: 1 }}>{a}</td><td className="cm-wrap">{b}</td></tr>))}</tbody></table>
);

export function ReferenceTab() {
  const [open, setOpen] = useState<string>('mayday');
  return (
    <div className="deck">
      <Panel title="Voice procedures & report formats" code="COM-F0" className="m6 l12" flush>
        <div className="cm-tpl">
          <div className="cm-tpl-nav" role="tablist">
            {TEMPLATES.map((t) => <button key={t.id} role="tab" aria-selected={open === t.id} className={open === t.id ? 'on' : ''} onClick={() => setOpen(t.id)}>{t.title.split(' — ')[0]}</button>)}
          </div>
          {TEMPLATES.filter((t) => t.id === open).map((t) => (
            <div key={t.id} className="pad col">
              <div className="row between wrap"><b style={{ letterSpacing: '0.08em' }}>{t.title}</b><button className="btn sm" onClick={() => copyText(t.lines.join('\n'), 'Template copied')}><Icon name="copy" size={12} />Copy</button></div>
              <div className="note ac">{t.when}</div>
              <ol className="cm-lines mono">{t.lines.map((l) => <li key={l}>{l}</li>)}</ol>
            </div>
          ))}
        </div>
      </Panel>
      <PhoneticPanel />
      <MorsePanel />
      <Panel title="Procedure words" code="COM-F3" className="m6 l6" flush><Pairs rows={PROWORDS} /></Panel>
      <Panel title="Q-codes" code="COM-F4" className="m3 l3" flush><Pairs rows={Q_CODES} /></Panel>
      <Panel title="CW prosigns" code="COM-F5" className="m3 l3" flush><Pairs rows={PROSIGNS} /></Panel>
      <Panel title="Signal reports (RST)" code="COM-F6" className="m6 l8" flush>
        <div className="scroll-x">
          <table className="tbl">
            <thead><tr><th>#</th><th>Readability</th><th>Strength</th><th>Tone (CW only)</th></tr></thead>
            <tbody>{RST.S.map((s, i) => (<tr key={i}><td className="ac">{i + 1}</td><td className="cm-wrap">{RST.R[i] ?? ''}</td><td className="cm-wrap">{s}</td><td className="cm-wrap faint">{RST.T[i]}</td></tr>))}</tbody>
          </table>
        </div>
        <div className="pad src">Voice reports give readability and strength only (“five nine”). On FM, plain language is normal: “full quieting”, “scratchy but readable”. Tactical radio checks use LOUD AND CLEAR / WEAK BUT READABLE / UNREADABLE.</div>
      </Panel>
      <Panel title="Ground-to-air signals" code="COM-F7" className="m6 l4">
        <div className="cm-gta">{GROUND_AIR.map(([s, m]) => (<div key={s}><b>{s}</b><span>{m}</span></div>))}</div>
        <div className="src" style={{ marginTop: 8 }}>ICAO ground-air visual code for survivors. Make symbols at least 2.5 m (8 ft) long with strong contrast against the ground. Any signal repeated three times — whistle blasts, fires, flashes — is a recognised distress signal.</div>
      </Panel>
    </div>
  );
}
