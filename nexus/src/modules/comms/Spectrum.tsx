import { useEffect, useMemo, useRef, useState } from 'react';
import { useSettings } from '../../core/settings';
import { antennaLengths, wavelengthM } from '../../core/rf';
import { Icon, Panel, useBp, useSize } from '../../ui';
import { ALLOCS, ITU_BANDS, MARKERS, SERVICES, fmtFreq, fmtLen, ituOf, parseFreq, type Alloc } from './bands';

const FULL: [number, number] = [Math.log10(0.003), Math.log10(300000)];
const MIN_SPAN = 0.04; // about 10 % of a frequency
const clampView = (lo: number, hi: number): [number, number] => {
  let span = Math.min(FULL[1] - FULL[0], Math.max(MIN_SPAN, hi - lo));
  let a = lo + (hi - lo - span) / 2;
  a = Math.max(FULL[0], Math.min(FULL[1] - span, a));
  return [a, a + span];
};

const AUTH = (
  <>
    REFERENCE SUMMARY — rounded edges, major US uses only. Authoritative sources:{' '}
    <a href="https://www.fcc.gov/engineering-technology/policy-and-rules-division/general/radio-spectrum-allocation" target="_blank" rel="noreferrer">FCC Table of Frequency Allocations</a>
    {' · '}
    <a href="https://www.arrl.org/band-plan" target="_blank" rel="noreferrer">ARRL band plan</a>. Check them before you transmit.
  </>
);

function Detail({ sel, probe }: { sel: Alloc | null; probe: number | null }) {
  const imp = useSettings().units === 'imperial';
  const f = sel ? Math.sqrt(sel.from * sel.to) : probe;
  if (f === null) return <div className="note">Tap a coloured block, or type a frequency above, to see who uses it, how far it travels and how big its antenna is.</div>;
  const itu = ituOf(f);
  const svc = sel ? SERVICES.find((s) => s.id === sel.service)! : null;
  const here = sel ? [] : ALLOCS.filter((a) => f >= a.from && f <= a.to);
  const near = MARKERS.filter((m) => (sel ? m.f >= sel.from && m.f <= sel.to : Math.abs(Math.log10(m.f / f)) < 0.01));
  const a = antennaLengths(f);
  return (
    <div className="col">
      <div>
        <div className="row wrap" style={{ gap: 8 }}>
          <b style={{ fontSize: 'var(--fs-lg)' }}>{sel ? sel.name : fmtFreq(f)}</b>
          {svc && <span className="tag" style={{ color: svc.color, borderColor: svc.color }}>{svc.label}</span>}
          <span className="tag">{itu.id}</span>
        </div>
        {sel && <div className="mono dim" style={{ marginTop: 2 }}>{fmtFreq(sel.from)} – {fmtFreq(sel.to)}</div>}
      </div>
      {sel && <div style={{ color: 'var(--tx1)', fontSize: 'var(--fs-sm)', lineHeight: 1.5 }}>{sel.note}</div>}
      {!sel && (here.length ? (
        <ul className="cm-lines">
          {here.map((x) => (
            <li key={x.name}><b>{x.name}</b> <span className="faint mono">{fmtFreq(x.from)}–{fmtFreq(x.to)}</span><br />{x.note}</li>
          ))}
        </ul>
      ) : (
        <div className="note">No entry in this summary covers {fmtFreq(f)}. That does not mean it is unused — look it up in the FCC table.</div>
      ))}
      {near.length > 0 && <div className="src">NOTABLE · {near.map((m) => `${fmtFreq(m.f)} ${m.name} — ${m.note}`).join(' · ')}</div>}
      <dl className="kv">
        <dt>Wavelength</dt>
        <dd>{sel ? `${fmtLen(wavelengthM(sel.to), false)} – ${fmtLen(wavelengthM(sel.from), false)}` : fmtLen(wavelengthM(f), imp)}</dd>
        <dt>Quarter-wave whip</dt>
        <dd>{fmtLen(a.quarterVertical, imp)}</dd>
        <dt>Half-wave dipole</dt>
        <dd>{fmtLen(a.dipole, imp)}</dd>
        {svc && (<><dt>Who may use it</dt><dd style={{ fontFamily: 'var(--f-ui)' }}>{svc.who}</dd></>)}
      </dl>
      {sel && <div className="src">Antenna sizes are for the middle of the block ({fmtFreq(f, 3)}), thin wire in free space.</div>}
      <div>
        <div className="lbl">How it travels — {itu.name} ({fmtFreq(itu.from)}–{fmtFreq(itu.to)})</div>
        <div style={{ color: 'var(--tx1)', fontSize: 'var(--fs-sm)', lineHeight: 1.5 }}>{itu.propagation}</div>
      </div>
    </div>
  );
}

export function SpectrumTab() {
  const bp = useBp();
  const [box, size] = useSize<HTMLDivElement>();
  const [view, setView] = useState<[number, number]>(FULL);
  const [sel, setSel] = useState<Alloc | null>(null);
  const [probe, setProbe] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [qErr, setQErr] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const W = Math.max(280, size.w || 320);
  const lane = bp === 'n' ? 15 : 19;
  const top = 34, axis = 22;
  const H = top + SERVICES.length * lane + 16 + axis;
  const padL = bp === 'n' ? 0 : 108;
  const plotW = W - padL;
  const x = (mhz: number) => padL + ((Math.log10(mhz) - view[0]) / (view[1] - view[0])) * plotW;

  const zoomAt = (factor: number, fracX = 0.5) => {
    const [lo, hi] = viewRef.current;
    const c = lo + (hi - lo) * fracX;
    setView(clampView(c - (c - lo) * factor, c + (hi - c) * factor));
  };
  const focus = (from: number, to: number) => {
    const a = Math.log10(from), b = Math.log10(to);
    const pad = Math.max(0.15, (b - a) * 0.6);
    setView(clampView(a - pad, b + pad));
  };

  // Wheel zoom needs a non-passive listener; drag pans; two fingers pinch.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY > 0 ? 1.25 : 0.8, Math.max(0, Math.min(1, (e.clientX - r.left - padL) / (r.width - padL))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [padL]);

  const ptrs = useRef(new Map<number, number>());
  const drag = useRef<{ x: number; view: [number, number]; dist: number } | null>(null);
  const moved = useRef(false);
  const rebase = () => {
    const xs = [...ptrs.current.values()];
    drag.current = xs.length ? { x: xs.reduce((a, b) => a + b, 0) / xs.length, view: viewRef.current, dist: xs.length > 1 ? Math.abs(xs[0] - xs[1]) : 0 } : null;
  };
  const onDown = (e: React.PointerEvent) => {
    if (ptrs.current.size === 0) moved.current = false;
    ptrs.current.set(e.pointerId, e.clientX);
    rebase();
  };
  const onMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId) || !drag.current) return;
    ptrs.current.set(e.pointerId, e.clientX);
    const xs = [...ptrs.current.values()];
    const d = drag.current;
    const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
    if (Math.abs(cx - d.x) > 5 || xs.length > 1) {
      if (!moved.current) (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      moved.current = true;
    }
    if (!moved.current) return;
    const span0 = d.view[1] - d.view[0];
    const span = xs.length > 1 && d.dist > 10 ? span0 * (d.dist / Math.max(10, Math.abs(xs[0] - xs[1]))) : span0;
    const mid = (d.view[0] + d.view[1]) / 2 - ((cx - d.x) / plotW) * span0;
    setView(clampView(mid - span / 2, mid + span / 2));
  };
  const onUp = (e: React.PointerEvent) => {
    ptrs.current.delete(e.pointerId);
    rebase();
  };

  const pick = (a: Alloc) => {
    setSel(a);
    setProbe(null);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const f = parseFreq(q);
    if (f === null || f < 0.003 || f > 300000) return setQErr(true);
    setQErr(false);
    const hits = ALLOCS.filter((a) => f >= a.from && f <= a.to).sort((a, b) => a.to / a.from - b.to / b.from);
    setSel(null);
    setProbe(f);
    if (hits[0]) focus(Math.min(f, hits[0].from), Math.max(f, hits[0].to));
    else focus(f * 0.8, f * 1.25);
  };

  const ticks = useMemo(() => {
    const out: { f: number; major: boolean }[] = [];
    const span = view[1] - view[0];
    for (let d = Math.floor(view[0]); d <= Math.ceil(view[1]); d++) {
      for (const m of span < 0.5 ? [1, 1.5, 2, 3, 4, 5, 6, 7, 8, 9] : span < 2.5 ? [1, 2, 5] : [1]) {
        const lf = d + Math.log10(m);
        if (lf >= view[0] && lf <= view[1]) out.push({ f: 10 ** lf, major: m === 1 });
      }
    }
    return out;
  }, [view]);

  const marker = probe ?? null;
  const zoomed = view[1] - view[0] < FULL[1] - FULL[0] - 0.01;

  const chart = (
    <Panel
      title="Radio spectrum"
      code="COM-S1"
      className="m6 l8"
      flush
      actions={
        <>
          <button className="btn sm icon" aria-label="Zoom out" onClick={() => zoomAt(1.6)} disabled={!zoomed}><Icon name="minus" size={12} /></button>
          <button className="btn sm icon" aria-label="Zoom in" onClick={() => zoomAt(0.6)}><Icon name="plus" size={12} /></button>
          <button className="btn sm" onClick={() => setView(FULL)} disabled={!zoomed}>All</button>
        </>
      }
    >
      <form className="pad row" onSubmit={submit} style={{ gap: 6 }}>
        <input className="inp" value={q} onChange={(e) => { setQ(e.target.value); setQErr(false); }} placeholder="Find a frequency — 146.52, 7.2 MHz, 2.4 GHz, 40 m" aria-label="Find a frequency" aria-invalid={qErr} enterKeyHint="search" />
        <button className="btn pri" type="submit"><Icon name="search" size={12} />Find</button>
      </form>
      {qErr && <div className="pad src crit" style={{ paddingTop: 0 }}>Enter a frequency between 3 kHz and 300 GHz, such as “462.5625” (MHz), “60 kHz” or “5.8 GHz”.</div>}
      <div className="cm-itu">
        {ITU_BANDS.map((b) => (
          <button key={b.id} className={`chip ${Math.log10(b.from) >= view[0] - 0.01 && Math.log10(b.to) <= view[1] + 0.01 && zoomed ? 'on' : ''}`} onClick={() => setView(clampView(Math.log10(b.from) - 0.05, Math.log10(b.to) + 0.05))}>{b.id}</button>
        ))}
      </div>
      <div ref={box} className="cm-spec">
        <svg ref={svgRef} width={W} height={H} role="img" aria-label="Radio spectrum allocations on a logarithmic frequency scale" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={(e) => e.pointerType === 'mouse' && onUp(e)}>
          <defs><clipPath id="cm-spec-clip"><rect x={padL} y={0} width={plotW} height={H} /></clipPath></defs>
          <g clipPath="url(#cm-spec-clip)">
            {ITU_BANDS.map((b, i) => {
              const x0 = x(b.from), x1 = x(b.to);
              if (x1 < padL || x0 > W) return null;
              const cx = (Math.max(x0, padL) + Math.min(x1, W)) / 2;
              return (
                <g key={b.id}>
                  <rect x={x0} y={0} width={x1 - x0} height={H - axis} fill={i % 2 ? 'var(--bg2)' : 'transparent'} opacity={0.5} />
                  <text x={cx} y={13} textAnchor="middle" className="cm-sp-itu">{b.id}</text>
                  {x1 - x0 > 150 && <text x={cx} y={25} textAnchor="middle" className="cm-sp-sub">{b.name}</text>}
                </g>
              );
            })}
            {ticks.map((t) => (
              <g key={t.f}>
                <line x1={x(t.f)} x2={x(t.f)} y1={top - 4} y2={H - axis + (t.major ? 5 : 3)} stroke="var(--line)" strokeWidth={t.major ? 1 : 0.5} />
                {(t.major || view[1] - view[0] < 2.5) && <text x={x(t.f)} y={H - 6} textAnchor="middle" className="cm-sp-tick">{fmtFreq(t.f, 3)}</text>}
              </g>
            ))}
            {SERVICES.map((s, li) => ALLOCS.filter((a) => a.service === s.id).map((a) => {
              const x0 = x(a.from), x1 = x(a.to);
              if (x1 < padL - 2 || x0 > W + 2) return null;
              const w = Math.max(3, x1 - x0);
              const on = sel === a;
              const y = top + li * lane;
              return (
                <g key={a.name + a.from} className="cm-sp-a" tabIndex={0} role="button" aria-label={`${a.name}, ${fmtFreq(a.from)} to ${fmtFreq(a.to)}`} onClick={() => !moved.current && pick(a)} onKeyDown={(e) => e.key === 'Enter' && pick(a)}>
                  <rect x={x0 - (w - (x1 - x0)) / 2} y={y - 3} width={w} height={lane + 4} fill="transparent" />
                  <rect x={x0 - (w - (x1 - x0)) / 2} y={y + 1} width={w} height={lane - 3} fill={s.color} opacity={on ? 1 : 0.55} stroke={on ? 'var(--tx0)' : 'none'} strokeWidth={1.5} rx={1} />
                  {w > a.name.length * 5.6 + 8 && <text x={Math.max(x0, padL) + (Math.min(x1, W) - Math.max(x0, padL)) / 2} y={y + lane / 2 + 3} textAnchor="middle" className="cm-sp-lbl">{a.name}</text>}
                </g>
              );
            }))}
            {MARKERS.map((m) => {
              const mx = x(m.f);
              if (mx < padL || mx > W) return null;
              const y = top + SERVICES.length * lane;
              return (
                <g key={m.name}>
                  <path d={`M${mx} ${y + 2}l3.5 7h-7z`} fill="var(--tx1)" />
                  {view[1] - view[0] < 1.6 && <text x={mx} y={y + 19} textAnchor="middle" className="cm-sp-sub">{m.name}</text>}
                </g>
              );
            })}
            {marker !== null && x(marker) >= padL && x(marker) <= W && (
              <g>
                <line x1={x(marker)} x2={x(marker)} y1={top - 6} y2={H - axis} stroke="var(--tx0)" strokeDasharray="3 3" />
                <text x={Math.min(W - 40, Math.max(padL + 40, x(marker)))} y={top - 9} textAnchor="middle" className="cm-sp-probe">{fmtFreq(marker)}</text>
              </g>
            )}
          </g>
          {padL > 0 && SERVICES.map((s, li) => (
            <text key={s.id} x={padL - 8} y={top + li * lane + lane / 2 + 3} textAnchor="end" className="cm-sp-svc" fill={s.color}>{s.label}</text>
          ))}
        </svg>
      </div>
      <div className="pad col" style={{ gap: 6 }}>
        {padL === 0 && (
          <div className="cm-sp-key">
            {SERVICES.map((s) => <span key={s.id}><i style={{ background: s.color }} />{s.label}</span>)}
          </div>
        )}
        <div className="src">Each step right is ten times the frequency. Drag to slide, pinch or scroll to zoom, or tap a band name. ▲ marks single well-known frequencies. Showing {fmtFreq(10 ** view[0], 3)} – {fmtFreq(10 ** view[1], 3)}.</div>
        <div className="src">{AUTH}</div>
      </div>
    </Panel>
  );

  return (
    <div className="deck">
      {chart}
      <Panel title={sel ? 'Band detail' : probe !== null ? 'Frequency lookup' : 'Band detail'} code="COM-S2" className="m6 l4">
        <Detail sel={sel} probe={probe} />
      </Panel>
      <Panel title="The eight ITU bands" code="COM-S3" className="m6 l12" flush>
        {bp === 'n' ? (
          <div className="cm-itu-cards">
            {ITU_BANDS.map((b) => (
              <button key={b.id} onClick={() => setView(clampView(Math.log10(b.from) - 0.05, Math.log10(b.to) + 0.05))}>
                <span className="row between"><b className="ac mono">{b.id}</b><span className="mono dim">{fmtFreq(b.from)} – {fmtFreq(b.to)}</span></span>
                <span className="mono faint">waves {fmtLen(wavelengthM(b.to), false, 2)} – {fmtLen(wavelengthM(b.from), false, 2)}</span>
                <span>{b.propagation}</span>
                <span className="faint">{b.typical}</span>
              </button>
            ))}
          </div>
        ) : (
        <div className="scroll-x">
          <table className="tbl">
            <thead><tr><th>Band</th><th>Frequency</th><th>Wavelength</th><th>How it travels</th><th>Typical use</th></tr></thead>
            <tbody>
              {ITU_BANDS.map((b) => (
                <tr key={b.id} style={{ cursor: 'pointer' }} onClick={() => setView(clampView(Math.log10(b.from) - 0.05, Math.log10(b.to) + 0.05))}>
                  <td className="ac">{b.id}</td>
                  <td>{fmtFreq(b.from)} – {fmtFreq(b.to)}</td>
                  <td>{fmtLen(wavelengthM(b.to), false, 2)} – {fmtLen(wavelengthM(b.from), false, 2)}</td>
                  <td className="cm-wrap">{b.propagation}</td>
                  <td className="cm-wrap">{b.typical}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
        <div className="pad src">ITU band names are international definitions; the propagation notes are general physics, not predictions for today — see the Propagation tab for current conditions.</div>
      </Panel>
    </div>
  );
}
