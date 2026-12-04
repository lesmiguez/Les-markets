import { useEffect, useMemo, useRef, useState } from 'react';
import { useSource } from '../../core/data';
import { useStore } from '../../core/store';
import { clock, duration, stamp } from '../../core/format';
import { PROBE_TARGETS, netlog, publicIp, useLink, type NetLogEntry, type ProbeTarget } from '../../sources/net';
import { Empty, Icon, LineChart, Panel, Seg, Stat, useNow, useSize } from '../../ui';

interface Sample { t: number; ms: number | null }
interface Phases { dns: number; tcp: number; tls: number; wait: number; recv: number; total: number; proto: string; reused: boolean; viaWorker: boolean; bytes: number }
const MAX_SAMPLES = 600;
const MAX_RUN_MS = 10 * 60_000;

/** One timed HTTPS request. Also returns the browser's Resource Timing phases when it exposes them. */
async function probe(t: ProbeTarget, timeout = 6000): Promise<{ ms: number | null; phases: Phases | null }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const url = `${t.url}${t.url.includes('?') ? '&' : '?'}nx=${Math.random().toString(36).slice(2)}`;
  const t0 = performance.now();
  try {
    const res = await fetch(url, { mode: t.sameOrigin ? 'same-origin' : 'no-cors', cache: 'no-store', signal: ctl.signal, credentials: 'omit' });
    const ms = performance.now() - t0;
    // The timing record is filed once the body has finished arriving.
    if (t.sameOrigin) await res.arrayBuffer().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 30));
    let phases: Phases | null = null;
    const e = performance.getEntriesByName(url).pop() as PerformanceResourceTiming | undefined;
    // Cross-origin entries are zeroed unless the server sends Timing-Allow-Origin.
    if (e && e.responseStart > 0 && e.requestStart > 0) {
      const tlsStart = e.secureConnectionStart > 0 ? e.secureConnectionStart : e.connectEnd;
      phases = {
        dns: e.domainLookupEnd - e.domainLookupStart, tcp: tlsStart - e.connectStart, tls: e.connectEnd - tlsStart,
        wait: e.responseStart - e.requestStart, recv: e.responseEnd - e.responseStart, total: e.duration, proto: e.nextHopProtocol || '',
        reused: e.connectEnd - e.connectStart < 0.01, viaWorker: e.workerStart > 0 && e.transferSize === 0, bytes: e.transferSize,
      };
    }
    performance.clearResourceTimings();
    return { ms, phases };
  } catch {
    return { ms: null, phases: null };
  } finally {
    clearTimeout(timer);
  }
}

const pctile = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null);
const fmt = (v: number | null) => (v === null ? '—' : v < 10 ? v.toFixed(1) : v.toFixed(0));

function Sampler() {
  const link = useLink();
  const [targetId, setTargetId] = useState(PROBE_TARGETS[0].id);
  const [every, setEvery] = useState<'1' | '2' | '5'>('2');
  const [running, setRunning] = useState(false);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [phases, setPhases] = useState<Phases | null>(null);
  const [first, setFirst] = useState<Phases | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [why, setWhy] = useState('');
  const started = useRef(0);
  const target = PROBE_TARGETS.find((t) => t.id === targetId)!;

  useEffect(() => {
    if (!running) return;
    let live = true, busy = false, n = 0;
    started.current = Date.now();
    const tick = async () => {
      if (!live || busy) return;
      if (Date.now() - started.current > MAX_RUN_MS) { setRunning(false); setWhy('Stopped automatically after 10 minutes to save data and battery.'); return; }
      if (document.visibilityState === 'hidden') { setSkipped((s) => s + 1); return; }
      busy = true;
      const r = await probe(target);
      busy = false;
      if (!live) return;
      n++;
      setSamples((s) => [...s, { t: Date.now(), ms: r.ms }].slice(-MAX_SAMPLES));
      if (r.phases) { setPhases(r.phases); if (n === 1) setFirst(r.phases); }
    };
    tick();
    const id = setInterval(tick, +every * 1000);
    return () => { live = false; clearInterval(id); };
  }, [running, every, target]);

  const start = () => { setSamples([]); setPhases(null); setFirst(null); setSkipped(0); setWhy(''); setRunning(true); };
  const st = useMemo(() => {
    // The first request of a run pays for connection setup, so it is charted but left out of the figures.
    const base = samples.slice(samples.length > 1 ? 1 : 0);
    const good = base.filter((s) => s.ms !== null).map((s) => s.ms!);
    const sorted = [...good].sort((a, b) => a - b);
    const jitter = good.length > 1 ? good.slice(1).reduce((a, v, i) => a + Math.abs(v - good[i]), 0) / (good.length - 1) : null;
    return { n: base.length, lost: base.length - good.length, min: sorted[0] ?? null, med: pctile(sorted, 0.5), p95: pctile(sorted, 0.95), max: sorted[sorted.length - 1] ?? null, jitter };
  }, [samples]);
  const lossPct = st.n ? (st.lost / st.n) * 100 : 0;
  const top = st.max ?? 100;
  const ph = phases;
  const seg = ph ? [
    { k: 'DNS lookup', v: ph.dns, c: 'var(--vio)' }, { k: 'TCP connect', v: ph.tcp, c: 'var(--blue)' }, { k: 'TLS handshake', v: ph.tls, c: 'var(--ac)' },
    { k: 'Waiting for server', v: ph.wait, c: 'var(--ok)' }, { k: 'Receiving', v: ph.recv, c: 'var(--warn)' },
  ] : [];
  const segSum = seg.reduce((a, s) => a + s.v, 0) || 1;

  return (
    <Panel title="Live latency monitor" code="COM-M1" className="m6 l8" actions={<Seg value={every} onChange={setEvery} options={[{ v: '1', l: '1 s' }, { v: '2', l: '2 s' }, { v: '5', l: '5 s' }]} label="Sample interval" />}>
      <div className="col">
        <div className="row wrap between" style={{ gap: 8 }}>
          <button className={`btn lg ${running ? '' : 'pri'}`} onClick={() => (running ? setRunning(false) : start())} disabled={!running && !link.online}>
            <Icon name={running ? 'pause' : 'play'} size={13} />{running ? 'Stop' : samples.length ? 'Start again' : 'Start monitoring'}
          </button>
          <div className="row wrap" style={{ gap: 4 }}>
            {PROBE_TARGETS.map((t) => <button key={t.id} className={`chip ${t.id === targetId ? 'on' : ''}`} disabled={running} onClick={() => setTargetId(t.id)}>{t.label}</button>)}
          </div>
        </div>
        {samples.length === 0 ? (
          <div className="note">{link.online ? 'Sends one small HTTPS request every few seconds and charts how long each takes. Spikes mean a congested or weak link; gaps in red are requests that never came back. Stops by itself after 10 minutes.' : 'The device reports it is offline — there is nothing to measure.'}</div>
        ) : (
          <>
            <div className="stats">
              <Stat label="Median" value={fmt(st.med)} unit="ms" tone={st.med === null ? 'crit' : st.med <= 120 ? 'ok' : st.med <= 300 ? 'blue' : 'warn'} />
              <Stat label="Jitter" value={fmt(st.jitter)} unit="ms" sub="avg change sample to sample" tone={st.jitter !== null && st.jitter > 50 ? 'warn' : undefined} />
              <Stat label="Lost" value={lossPct.toFixed(lossPct && lossPct < 10 ? 1 : 0)} unit="%" sub={`${st.lost} of ${st.n} requests`} tone={lossPct > 5 ? 'crit' : lossPct > 0 ? 'warn' : 'ok'} />
              <Stat label="Min / 95 % / max" value={`${fmt(st.min)} / ${fmt(st.p95)} / ${fmt(st.max)}`} size="sm" unit="ms" />
            </div>
            <LineChart
              height={160}
              series={[
                { name: 'Round trip', color: 'ac', area: true, points: samples.map((s) => ({ x: s.t, y: s.ms })) },
                { name: 'Lost', color: 'crit', bars: true, points: samples.filter((s) => s.ms === null).map((s) => ({ x: s.t, y: top })) },
              ]}
              yDomain={[0, 'auto']}
              xFormat={(x) => clock(x, undefined, true)}
              yFormat={(y) => `${y.toFixed(0)} ms`}
              ariaLabel="HTTPS round-trip time per sample"
            />
            <div className="src">{target.label} · one request every {every} s · {running ? 'running' : 'stopped'} · first sample (connection setup) left out of the figures{skipped ? ` · ${skipped} samples skipped while the app was in the background (browsers pause timers there)` : ''}. {why}</div>
          </>
        )}
        {ph && (
          <div className="col" style={{ gap: 6 }}>
            <div className="lbl">Where the time went — last request ({fmt(ph.total)} ms{ph.proto ? ` · ${ph.proto}` : ''})</div>
            {ph.viaWorker ? (
              <div className="note">This request was answered by the app’s offline cache, not the network, so it says nothing about the link. Pick another target.</div>
            ) : (
              <>
                <div className="cm-phase">{seg.filter((s) => s.v > 0.05).map((s) => <i key={s.k} style={{ background: s.c, flexGrow: s.v / segSum }} title={`${s.k} ${s.v.toFixed(1)} ms`} />)}</div>
                <div className="cm-sp-key">{seg.map((s) => <span key={s.k}><i style={{ background: s.c }} />{s.k} <b className="mono">{s.v.toFixed(1)}</b></span>)}</div>
                <div className="src">
                  From the browser’s Resource Timing record. {ph.reused ? 'The connection was reused, so DNS, TCP and TLS read zero — that is normal after the first request.' : 'This request opened a new connection.'}
                  {first && !first.reused && ph.reused ? ` First request of this run: DNS ${first.dns.toFixed(0)} ms, TCP ${first.tcp.toFixed(0)} ms, TLS ${first.tls.toFixed(0)} ms.` : ''}
                </div>
              </>
            )}
          </div>
        )}
        {samples.length > 0 && !ph && <div className="src">{target.sameOrigin ? 'This browser did not provide a timing breakdown for the request.' : `No timing breakdown for ${target.label}: browsers only reveal DNS/TCP/TLS phases for this app’s own host (pick “NEXUS host”) or for servers that send a Timing-Allow-Origin header.`} Total round-trip time is still measured.</div>}
        <div className="src">HTTPS round-trip from this browser, measured here and now — not ICMP ping. Each sample uses roughly 1–3 kB of data.</div>
      </div>
    </Panel>
  );
}

const SPANS = { '1h': 3600_000, '24h': 86400_000, '7d': 7 * 86400_000 } as const;

function Timeline() {
  const log = useStore(netlog);
  const now = useNow(30000);
  const [span, setSpan] = useState<keyof typeof SPANS>('24h');
  const [box, size] = useSize<HTMLDivElement>();
  const from = now - SPANS[span];
  const asc = useMemo(() => [...log].sort((a, b) => a.t - b.t), [log]);
  const segs = useMemo(() => {
    const out: { a: number; b: number; s: 'on' | 'off' | 'unknown' }[] = [];
    asc.forEach((e, i) => {
      const next = asc[i + 1];
      const end = next ? next.t : now;
      // A new session entry means the app was closed in between: that stretch is unknown.
      const s = next?.event === 'start' ? 'unknown' : e.event === 'offline' ? 'off' : 'on';
      if (end > from) out.push({ a: Math.max(e.t, from), b: end, s });
    });
    return out;
  }, [asc, from, now]);
  const W = Math.max(200, size.w), H = 54;
  const X = (t: number) => ((t - from) / (now - from)) * W;
  const inWin = asc.filter((e) => e.t >= from);
  const count = (ev: NetLogEntry['event']) => inWin.filter((e) => e.event === ev).length;
  const offMs = segs.filter((s) => s.s === 'off').reduce((a, s) => a + s.b - s.a, 0);
  const knownMs = segs.filter((s) => s.s !== 'unknown').reduce((a, s) => a + s.b - s.a, 0);
  const col = { on: 'var(--ok)', off: 'var(--crit)', unknown: 'var(--bg3)' };
  const changes = inWin.filter((e) => e.event === 'change' || e.event === 'offline' || e.event === 'online').slice(-6).reverse();
  return (
    <Panel title="Connection timeline" code="COM-M2" className="m6 l8" actions={<Seg value={span} onChange={setSpan} options={['1h', '24h', '7d']} label="Window" />}>
      <div className="col">
        {asc.length === 0 ? <Empty title="Nothing recorded yet">Changes are logged while NEXUS is open.</Empty> : (
          <>
            <div ref={box}>
              <svg width={W} height={H} role="img" aria-label="Online and offline periods">
                <rect x={0} y={10} width={W} height={18} fill="var(--bg2)" />
                {segs.map((s, i) => <rect key={i} x={X(s.a)} y={10} width={Math.max(1, X(s.b) - X(s.a))} height={18} fill={col[s.s]} opacity={s.s === 'on' ? 0.55 : 0.9} />)}
                {inWin.filter((e) => e.event === 'change').map((e, i) => <path key={i} d={`M${X(e.t)} 2l4 6h-8z`} fill="var(--blue)" />)}
                {inWin.filter((e) => e.event === 'test').map((e, i) => <circle key={i} cx={X(e.t)} cy={34} r={2.5} fill="var(--ac)" />)}
                {[0, 0.25, 0.5, 0.75, 1].map((f) => <text key={f} x={Math.min(W - 2, Math.max(2, f * W))} y={H - 2} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'} className="cm-sp-tick">{f === 1 ? 'now' : span === '7d' ? stamp(from + f * SPANS[span]).slice(0, 6) : clock(from + f * SPANS[span])}</text>)}
              </svg>
            </div>
            <div className="cm-sp-key">
              <span><i style={{ background: col.on }} />Online</span><span><i style={{ background: col.off }} />Offline</span><span><i style={{ background: col.unknown, outline: '1px solid var(--line2)' }} />App closed — unknown</span>
              <span><b className="blue">▲</b> network type changed</span><span><b className="ac">●</b> diagnostics run</span>
            </div>
            <div className="stats">
              <Stat label="Drops" value={count('offline')} tone={count('offline') ? 'warn' : 'ok'} size="sm" sub={offMs ? `${duration(offMs)} offline` : 'none seen'} />
              <Stat label="Type changes" value={count('change')} size="sm" sub="e.g. 4G ↔ Wi-Fi class" />
              <Stat label="Watched" value={knownMs ? duration(knownMs) : '—'} size="sm" sub={`of the last ${span}`} />
            </div>
            {changes.length > 0 && (
              <ul className="cm-lines">
                {changes.map((e, i) => <li key={i}><span className="mono faint">{stamp(e.t)}</span> · {e.event === 'offline' ? <b className="crit">went offline</b> : e.event === 'online' ? <b className="ok">back online</b> : <>network changed to <b>{e.effectiveType?.toUpperCase() ?? e.type ?? 'unknown'}</b>{e.downlink !== undefined ? ` · est. ${e.downlink} Mbps` : ''}{e.rtt !== undefined ? ` · est. ${e.rtt} ms` : ''}</>}</li>)}
              </ul>
            )}
          </>
        )}
        <div className="src">Built from this device’s own log of browser online/offline and Network Information events. “Online” means the device has a network — not that the internet is reachable; run the monitor for that. Nothing is recorded while the app is closed.</div>
      </div>
    </Panel>
  );
}

function Limits() {
  const ip = useSource(publicIp);
  const link = useLink();
  const addr = ip.data?.ip;
  const v6 = !!addr && addr.includes(':');
  return (
    <Panel title="What a browser can and cannot measure" code="COM-M3" className="m6 l4" of={ip}>
      <div className="col">
        <dl className="kv">
          <dt>Public address</dt><dd>{addr ?? (ip.status === 'error' ? 'unavailable' : '…')}</dd>
          <dt>IPv4 reachability</dt><dd className={addr ? (v6 ? '' : 'ok') : 'faint'}>{addr ? (v6 ? 'not shown by this test' : 'confirmed') : 'not tested'}</dd>
          <dt>IPv6 reachability</dt><dd className={v6 ? 'ok' : 'faint'}>{v6 ? 'confirmed' : 'not tested'}</dd>
          <dt>Network Information API</dt><dd className={link.supported ? 'ok' : 'faint'}>{link.supported ? 'available' : 'not in this browser'}</dd>
        </dl>
        <div className="src">The address comes from one echo request to ipify, which answers over IPv4 only — so IPv6 is reported as “not tested” rather than guessed. A dual-stack echo service would be needed to test it.</div>
        <div className="lbl">Measured here</div>
        <ul className="cm-can">
          <li className="y">HTTPS round-trip time, jitter and failed requests</li>
          <li className="y">DNS / TCP / TLS phases for this app’s own host</li>
          <li className="y">Download speed (Link tab, on request)</li>
          <li className="y">Online / offline and network-type changes while open</li>
        </ul>
        <div className="lbl">Not possible from a web page</div>
        <ul className="cm-can">
          <li>ICMP ping and traceroute (no raw sockets)</li>
          <li>True packet loss — only failed HTTPS requests are seen</li>
          <li>Wi-Fi name, signal bars, channel or cell tower</li>
          <li>Your local IP address, router or DNS server</li>
          <li>Upload speed without a server to receive it</li>
          <li>Anything while the app is closed or in the background</li>
        </ul>
        <div className="src">These need a native tool or the planned NEXUS gateway on your own hardware.</div>
      </div>
    </Panel>
  );
}

export function MonitorTab() {
  return (
    <div className="deck">
      <Sampler />
      <Limits />
      <Timeline />
    </div>
  );
}
