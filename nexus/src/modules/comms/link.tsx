import { useRef, useState } from 'react';
import { useSource } from '../../core/data';
import { useSettings, patchSettings } from '../../core/settings';
import { useStore } from '../../core/store';
import { duration, num, rel, stamp, utcStamp } from '../../core/format';
import { outages } from '../../sources/intel';
import { satStarlink } from '../../sources/space';
import { gradeLink, logNet, measureDownlink, netlog, publicIp, runProbes, useLink, PROBE_TARGETS, type ProbeResult, type Throughput } from '../../sources/net';
import { ConfirmBtn, Empty, Fresh, Gate, Icon, LineChart, Panel, Seg, Spark, Src, Stat, copyText, downloadFile, toast, useNow } from '../../ui';

const ms = (v: number | null) => (v === null ? '—' : v.toFixed(0));

function Diagnostics() {
  const link = useLink();
  const [count, setCount] = useState<'5' | '10'>('5');
  const [res, setRes] = useState<ProbeResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [tp, setTp] = useState<{ state: 'idle' | 'run' | 'ok' | 'err'; mbps?: number; r?: Throughput; err?: string }>({ state: 'idle' });
  const armed = useRef(false);
  const [confirmTp, setConfirmTp] = useState(false);

  const run = async () => {
    setBusy(true);
    setDone(null);
    try {
      const r = await runProbes(+count, setRes);
      setRes(r);
      const ok = r.filter((x) => x.median !== null);
      const g = gradeLink(r);
      logNet('test', {
        medianMs: ok.length ? Math.round(ok.map((x) => x.median!).sort((a, b) => a - b)[Math.floor(ok.length / 2)]) : undefined,
        jitterMs: ok.length ? Math.round(Math.max(...ok.map((x) => x.jitter ?? 0))) : undefined,
        lossPct: Math.round(r.reduce((a, x) => a + x.lossPct, 0) / r.length),
        grade: g.grade,
      });
      setDone(Date.now());
    } finally {
      setBusy(false);
    }
  };
  const throughput = async () => {
    setConfirmTp(false);
    setTp({ state: 'run', mbps: 0 });
    try {
      const r = await measureDownlink(4_000_000, (mbps) => setTp({ state: 'run', mbps }));
      setTp({ state: 'ok', r });
      logNet('test', { mbps: +r.mbps.toFixed(1) });
    } catch (e: any) {
      setTp({ state: 'err', err: e.message });
    }
  };
  const grade = res && !busy ? gradeLink(res) : null;
  void armed;

  return (
    <Panel title="Link diagnostics" code="COM-02" className="m6 l8" actions={<Seg value={count} options={[{ v: '5', l: '5×' }, { v: '10', l: '10×' }]} onChange={setCount} label="Samples per target" />}>
      <div className="col">
        <div className="row wrap between">
          <button className="btn pri lg" onClick={run} disabled={busy || !link.online}>
            <Icon name={busy ? 'refresh' : 'play'} size={13} />
            {busy ? 'Measuring…' : 'Run diagnostics'}
          </button>
          {grade ? (
            <div className="right">
              <div className={`mono ${grade.cls}`} style={{ fontSize: 18, letterSpacing: '0.08em' }}>{grade.grade}</div>
              <div className="src">{grade.basis}</div>
            </div>
          ) : (
            <div className="src right">{!link.online ? 'Device reports offline — nothing to measure.' : busy ? 'Timing HTTP round-trips…' : 'No test run this session.'}</div>
          )}
        </div>
        {res && (
          <div className="scroll-x">
            <table className="tbl">
              <thead>
                <tr><th>Target</th><th className="r">Min</th><th className="r">Median</th><th className="r">Max</th><th className="r">Jitter</th><th className="r">Loss</th><th>Samples</th></tr>
              </thead>
              <tbody>
                {res.map((r) => (
                  <tr key={r.id}>
                    <td>{r.label}</td>
                    <td className="r">{ms(r.min)}</td>
                    <td className={`r ${r.median === null ? 'crit' : ''}`}>{r.median === null ? (r.samples.length ? 'no reply' : '…') : ms(r.median)}</td>
                    <td className="r">{ms(r.max)}</td>
                    <td className="r">{ms(r.jitter)}</td>
                    <td className={`r ${r.lossPct > 0 ? 'warn' : ''}`}>{r.samples.length ? r.lossPct.toFixed(0) + '%' : '—'}</td>
                    <td><Spark values={r.samples.filter((x): x is number => x !== null)} color="ac" width={64} height={16} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="src">
          Milliseconds per HTTPS request from this browser — includes TLS and server time, so it reads higher than ICMP ping. The first sample to each target (connection setup) is discarded. Targets: {PROBE_TARGETS.map((t) => t.label).join(', ')}.
          {done && ` Completed ${stamp(done)}.`}
        </div>
        <div className="src">GRADE THRESHOLDS · GOOD: median ≤120 ms, jitter ≤50 ms, loss ≤5% · FAIR: median ≤300 ms, jitter ≤150 ms · DEGRADED: median ≤800 ms, loss &lt;25% · POOR beyond that · NO LINK: no target answered.</div>
        <hr className="hr" style={{ margin: '2px 0' }} />
        <div className="row wrap between">
          <div className="grow" style={{ minWidth: 180 }}>
            <div className="lbl">Downlink throughput</div>
            {tp.state === 'idle' && <div className="src">Downloads about 4 MB from Cloudflare’s public speed-test endpoint. Uses mobile data.</div>}
            {tp.state === 'run' && <div className="mono ac">{(tp.mbps ?? 0).toFixed(1)} Mbps · measuring…</div>}
            {tp.state === 'ok' && tp.r && <div className="mono">{tp.r.mbps.toFixed(1)} <span className="faint">Mbps · {(tp.r.bytes / 1e6).toFixed(1)} MB in {(tp.r.ms / 1000).toFixed(1)} s</span></div>}
            {tp.state === 'err' && <div className="mono crit">{tp.err}</div>}
          </div>
          {confirmTp ? (
            <div className="row">
              <button className="btn sm pri" onClick={throughput}>Use ≈4 MB</button>
              <button className="btn sm" onClick={() => setConfirmTp(false)}>Cancel</button>
            </div>
          ) : (
            <button className="btn sm" onClick={() => setConfirmTp(true)} disabled={tp.state === 'run' || !link.online}>Test throughput</button>
          )}
        </div>
      </div>
    </Panel>
  );
}

function LinkState() {
  const link = useLink();
  const ip = useSource(publicIp);
  return (
    <Panel title="Link state" code="COM-01" className="m6 l4" of={ip}>
      <div className="col">
        <div className="stats">
          <Stat label="Device link" value={link.online ? 'ONLINE' : 'OFFLINE'} tone={link.online ? 'ok' : 'crit'} sub="navigator.onLine" />
          <Stat label="Public address" value={ip.data?.ip ?? (ip.status === 'error' ? 'unavailable' : '…')} size="sm" sub={ip.data ? <button className="ac" onClick={() => copyText(ip.data!.ip, 'Address copied')}>copy</button> : ip.error} />
        </div>
        <hr className="hr" style={{ margin: 0 }} />
        {link.supported ? (
          <>
            <div className="stats">
              <Stat label="Effective type" value={link.effectiveType?.toUpperCase() ?? '—'} size="sm" />
              <Stat label="Downlink" value={link.downlink ?? '—'} unit="Mbps" size="sm" />
              <Stat label="Round trip" value={link.rtt ?? '—'} unit="ms" size="sm" />
              <Stat label="Bearer" value={link.type ?? 'n/a'} size="sm" />
            </div>
            <div className="src">BROWSER ESTIMATE — Network Information API. Values are rounded and capped by the browser for privacy (downlink tops out near 10 Mbps); use the diagnostics for measured figures.{link.saveData ? ' Data Saver is on.' : ''}</div>
          </>
        ) : (
          <div className="note">Connection type, downlink and RTT estimates are not exposed by this browser (the Network Information API is Chromium-only). Run diagnostics for measured timings.</div>
        )}
        <Src of={ip} />
      </div>
    </Panel>
  );
}

function Starlink() {
  const s = useSettings();
  const [load, setLoad] = useState(() => satStarlink.get().data !== undefined);
  const sl = useSource(satStarlink, load);
  const [gw, setGw] = useState(s.gatewayUrl);
  const shells = (() => {
    if (!sl.data) return null;
    const by = new Map<string, number>();
    for (const o of sl.data) {
      const k = `${Math.round(o.INCLINATION)}°`;
      by.set(k, (by.get(k) ?? 0) + 1);
    }
    return [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  })();
  return (
    <Panel title="Starlink" code="COM-03" className="m6 l6" of={load ? sl : undefined}>
      <div className="col">
        <div className="row between">
          <div>
            <div className="lbl">Dish telemetry</div>
            <div className="mono warn">NOT CONNECTED</div>
          </div>
          <span className="tag">{s.gatewayUrl ? 'gateway saved · not queried' : 'no gateway'}</span>
        </div>
        <div className="note">
          A browser cannot read your dish. Its status API is gRPC on the local network (192.168.100.1:9200), which web pages cannot call, and account telemetry needs your Starlink login. NEXUS shows only what is public: constellation elements and regional outage signals.
        </div>
        <div>
          <div className="lbl" style={{ marginBottom: 4 }}>Constellation (public orbital elements)</div>
          {!load ? (
            <div className="row wrap between">
              <span className="src">Several MB download from CelesTrak; cached for 12 hours.</span>
              <button className="btn sm" onClick={() => setLoad(true)}>Load constellation</button>
            </div>
          ) : (
            <Gate of={sl} lines={2}>
              {(d) => (
                <div className="col">
                  <div className="stats">
                    <Stat label="Tracked objects" value={num(d.length)} sub="on orbit, catalogued" />
                    <Stat label="Median period" value={num(1440 / [...d].map((o) => o.MEAN_MOTION).sort((a, b) => a - b)[Math.floor(d.length / 2)], 1)} unit="min" />
                  </div>
                  {shells && <div className="src">BY INCLINATION · {shells.map(([k, n]) => `${k}: ${n}`).join(' · ')}</div>}
                  <Src of={sl} />
                </div>
              )}
            </Gate>
          )}
        </div>
        <div>
          <div className="lbl" style={{ marginBottom: 4 }}>Integration point — NEXUS gateway</div>
          <div className="row">
            <input className="inp" value={gw} inputMode="url" placeholder="https://deck.local:8443" aria-label="Gateway URL" onChange={(e) => setGw(e.target.value)} />
            <button className="btn" disabled={gw.trim() === s.gatewayUrl} onClick={() => { patchSettings({ gatewayUrl: gw.trim() }); toast(gw.trim() ? 'Gateway URL saved' : 'Gateway cleared'); }}>Save</button>
          </div>
          <div className="src" style={{ marginTop: 4 }}>
            Reserved for a small service on your own hardware (cyberdeck, router) that can reach the dish. Planned contract: <span className="mono dim">GET {'{gateway}'}/starlink/status</span> → JSON {'{ state, uptimeS, downlinkBps, uplinkBps, popPingMs, obstructionPct, alerts[] }'} served over HTTPS with CORS for this origin. This build stores the URL but does not call the Starlink route.
          </div>
        </div>
      </div>
    </Panel>
  );
}

function Outages() {
  const o = useSource(outages);
  useNow(60000);
  return (
    <Panel title="Internet outage signals" code="COM-04" className="m6 l6" of={o} flush>
      <Gate of={o} isEmpty={(d) => !d.length} empty={<><b>No country-level events</b>IODA reports no outage events in the last 48 hours.</>}>
        {(d) => (
          <>
            <div className="scroll-x scroll-y" style={{ maxHeight: 320 }}>
              <table className="tbl">
                <thead><tr><th>Country</th><th>State</th><th className="r">Score</th><th className="r">Began</th><th className="r">Duration</th><th>Signal</th></tr></thead>
                <tbody>
                  {d.slice(0, 40).map((x) => {
                    const ongoing = x.start + x.duration > Date.now() - 30 * 60_000;
                    return (
                      <tr key={x.id}>
                        <td><a href={`https://ioda.inetintel.cc.gatech.edu/country/${x.code}`} target="_blank" rel="noreferrer">{x.name}</a></td>
                        <td className={ongoing ? 'warn' : 'faint'}>{ongoing ? 'ongoing' : 'ended'}</td>
                        <td className="r">{num(x.score)}</td>
                        <td className="r">{rel(x.start)}</td>
                        <td className="r">{duration(x.duration)}</td>
                        <td className="faint">{x.datasource}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="pad">
              <div className="src">Events detected by IODA from BGP, active probing and network-telescope signals; highest-scoring event per country, last 48 h. A signal is a measurement anomaly, not a confirmed outage.</div>
              <Src of={o} />
            </div>
          </>
        )}
      </Gate>
    </Panel>
  );
}

export function LinkTab() {
  return (
    <div className="deck">
      <LinkState />
      <Diagnostics />
      <Starlink />
      <Outages />
    </div>
  );
}

const EVENT_CLS: Record<string, string> = { online: 'ok', offline: 'crit', test: 'ac', change: 'blue', start: 'faint' };

export function HistoryTab() {
  const log = useStore(netlog);
  const tests = log.filter((e) => e.event === 'test' && e.medianMs !== undefined).reverse();
  const csv = () => {
    const cols = ['t', 'event', 'type', 'effectiveType', 'downlink', 'rtt', 'medianMs', 'jitterMs', 'lossPct', 'mbps', 'grade', 'ip'] as const;
    downloadFile(`nexus-netlog-${new Date().toISOString().slice(0, 10)}.csv`, [cols.join(','), ...log.map((e) => cols.map((c) => (c === 't' ? new Date(e.t).toISOString() : e[c] ?? '')).join(','))].join('\n'), 'text/csv');
  };
  return (
    <div className="deck">
      <Panel title="Latency over time" code="COM-H1" className="m6 l5">
        {tests.length >= 2 ? (
          <>
            <LineChart height={170} series={[{ name: 'Median RTT', color: 'ac', area: true, points: tests.map((e) => ({ x: e.t, y: e.medianMs! })) }]} xFormat={(x) => stamp(x)} yFormat={(y) => `${y.toFixed(0)} ms`} yDomain={[0, 'auto']} />
            <div className="src">Median HTTP round-trip of each diagnostics run recorded on this device ({tests.length} runs).</div>
          </>
        ) : (
          <Empty title="Not enough runs">Run link diagnostics at least twice to chart latency over time.</Empty>
        )}
      </Panel>
      <Panel title="Connection history" code="COM-H2" className="m6 l7" flush actions={<>
        <button className="btn sm" onClick={csv} disabled={!log.length}><Icon name="download" size={12} />CSV</button>
        <ConfirmBtn onConfirm={() => netlog.set([])}>Clear</ConfirmBtn>
      </>}>
        {log.length ? (
          <div className="scroll-x scroll-y" style={{ maxHeight: 460 }}>
            <table className="tbl">
              <thead><tr><th>Time (UTC)</th><th>Event</th><th>Bearer</th><th className="r">Median</th><th className="r">Jitter</th><th className="r">Loss</th><th className="r">Mbps</th><th>Grade</th><th>Address</th></tr></thead>
              <tbody>
                {log.slice(0, 200).map((e, i) => (
                  <tr key={e.t + '-' + i}>
                    <td>{utcStamp(e.t)}</td>
                    <td className={EVENT_CLS[e.event]}>{e.event === 'start' ? 'session' : e.event}</td>
                    <td className="faint">{e.effectiveType ?? e.type ?? '—'}</td>
                    <td className="r">{e.medianMs ?? '—'}</td>
                    <td className="r">{e.jitterMs ?? '—'}</td>
                    <td className="r">{e.lossPct !== undefined ? e.lossPct + '%' : '—'}</td>
                    <td className="r">{e.mbps ?? '—'}</td>
                    <td>{e.grade ?? ''}</td>
                    <td className="faint">{e.ip ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No history">Connectivity changes and diagnostics runs are logged here while NEXUS is open.</Empty>
        )}
        <div className="pad src">Recorded only while the app is open; a browser cannot monitor the link in the background. Newest 400 entries are kept on this device.</div>
      </Panel>
    </div>
  );
}

export { Fresh };
