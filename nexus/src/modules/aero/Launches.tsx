import { useState } from 'react';
import type { Live } from '../../core/data';
import * as F from '../../core/format';
import { useLocation } from '../../core/location';
import { distanceKm, bearingDeg, compassPoint } from '../../core/geo';
import type { Launch } from '../../sources/space';
import { Panel, Gate, Src, Stat, Sheet, Icon, Empty, useNow } from '../../ui';

type Filter = 'all' | 'spacex' | 'go' | 'week';

const statusTone = (abbrev: string) => (abbrev === 'Go' ? 'ok' : abbrev === 'TBC' ? 'blue' : abbrev === 'TBD' ? '' : abbrev === 'Hold' ? 'warn' : abbrev === 'In Flight' ? 'ac' : abbrev === 'Success' ? 'ok' : abbrev === 'Failure' ? 'crit' : '');

function Countdown({ t, now, big }: { t: number; now: number; big?: boolean }) {
  const c = F.countdown(t, now);
  return <span className={`num ${big ? 'countdown' : ''} ${t - now < 3600_000 && t > now ? 'ac' : ''}`}>{c}</span>;
}

function Detail({ l, onClose }: { l: Launch; onClose: () => void }) {
  const now = useNow(1000);
  const { loc } = useLocation();
  const [imgOk, setImgOk] = useState(true);
  const hasPad = l.lat !== null && l.lon !== null;
  return (
    <Sheet title={l.name} onClose={onClose}>
      <div className="col">
        {l.image && imgOk && <img className="launch-img" src={l.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)} />}
        <div className="row between wrap">
          <Countdown t={l.net} now={now} big />
          <span className={`tag ${statusTone(l.statusAbbrev)}`}>{l.status}</span>
        </div>
        <dl className="kv">
          <dt>NET (UTC)</dt>
          <dd>{F.utcStamp(l.net)}</dd>
          <dt>NET (local)</dt>
          <dd>{F.stamp(l.net)}</dd>
          <dt>Time precision</dt>
          <dd>{l.precision || '—'}</dd>
          {l.windowStart && l.windowEnd && l.windowEnd > l.windowStart && (
            <>
              <dt>Window</dt>
              <dd>{F.utcClock(l.windowStart, false)}–{F.utcClock(l.windowEnd, false)}Z ({F.duration(l.windowEnd - l.windowStart)})</dd>
            </>
          )}
          <dt>Provider</dt>
          <dd>{l.provider || '—'}</dd>
          <dt>Vehicle</dt>
          <dd>{l.rocket || '—'}</dd>
          <dt>Mission</dt>
          <dd>{l.mission || '—'}{l.missionType ? ` · ${l.missionType}` : ''}</dd>
          <dt>Target orbit</dt>
          <dd>{l.orbit || '—'}</dd>
          <dt>Pad</dt>
          <dd>{l.pad}{l.location ? `, ${l.location}` : ''}</dd>
          {hasPad && (
            <>
              <dt>Pad position</dt>
              <dd>{l.lat!.toFixed(4)}, {l.lon!.toFixed(4)}</dd>
              <dt>From you</dt>
              <dd>{F.qs(F.dist(distanceKm(loc.lat, loc.lon, l.lat!, l.lon!)))} · {compassPoint(bearingDeg(loc.lat, loc.lon, l.lat!, l.lon!))}</dd>
            </>
          )}
          {l.probability !== null && l.probability >= 0 && (
            <>
              <dt>Weather go probability</dt>
              <dd>{l.probability}%</dd>
            </>
          )}
          <dt>Webcast</dt>
          <dd>{l.webcast ? 'live now' : 'not live'}</dd>
        </dl>
        {l.description && <p className="dim" style={{ fontSize: 'var(--fs)', lineHeight: 1.5 }}>{l.description}</p>}
        <a className="btn pri" href={l.url} target="_blank" rel="noreferrer">
          <Icon name="ext" size={13} /> Open on Space Launch Now
        </a>
      </div>
    </Sheet>
  );
}

export function Launches({ live }: { live: Live<Launch[]> }) {
  const now = useNow(1000);
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const all = (live.data ?? []).filter((l) => l.net > now - 2 * 3600_000);
  const list = all.filter((l) => (filter === 'spacex' ? /spacex/i.test(l.provider) : filter === 'go' ? l.statusAbbrev === 'Go' : filter === 'week' ? l.net < now + 7 * 86400_000 : true));
  const next = list.find((l) => l.net > now) ?? list[0];
  const detail = open ? all.find((l) => l.id === open) : undefined;
  const counts = { all: all.length, spacex: all.filter((l) => /spacex/i.test(l.provider)).length, go: all.filter((l) => l.statusAbbrev === 'Go').length, week: all.filter((l) => l.net < now + 7 * 86400_000).length };
  const chips: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'spacex', label: 'SpaceX' },
    { id: 'go', label: 'Go for launch' },
    { id: 'week', label: 'Next 7 days' },
  ];
  return (
    <div className="deck">
      <Panel title="Next launch" code="LCH-01" of={live} className="l5 m6">
        <Gate of={live} isEmpty={() => !next} empty="No launches match this filter.">
          {() =>
            next && (
              <div className="col">
                <div className="lbl">{next.provider}</div>
                <button className="launch-title" onClick={() => setOpen(next.id)}>{next.name}</button>
                <Countdown t={next.net} now={now} big />
                <div className="row wrap" style={{ gap: 5 }}>
                  <span className={`tag ${statusTone(next.statusAbbrev)}`}>{next.status}</span>
                  {next.orbit && <span className="tag">{next.orbit}</span>}
                  {next.missionType && <span className="tag">{next.missionType}</span>}
                  {next.webcast && <span className="tag ac">Webcast live</span>}
                </div>
                <div className="stats">
                  <Stat size="sm" label="NET UTC" value={F.utcClock(next.net, false) + 'Z'} sub={F.dateShort(next.net, 'UTC')} />
                  <Stat size="sm" label="NET local" value={F.clock(next.net)} sub={F.dateShort(next.net)} />
                  <Stat size="sm" label="Precision" value={next.precision || '—'} />
                </div>
                <div className="dim trunc" style={{ fontSize: 'var(--fs-sm)' }}>
                  <Icon name="pin" size={12} className="inl" /> {next.pad}, {next.location}
                </div>
              </div>
            )
          }
        </Gate>
      </Panel>

      <Panel title="Manifest summary" code="LCH-02" of={live} className="l7 m6">
        <Gate of={live}>
          {() => {
            const byProv = new Map<string, number>();
            for (const l of all) byProv.set(l.provider || 'Unknown', (byProv.get(l.provider || 'Unknown') ?? 0) + 1);
            const top = [...byProv.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
            const max = top[0]?.[1] ?? 1;
            return (
              <div className="col">
                <div className="stats">
                  <Stat label="Listed" value={counts.all} sub="next 30 entries" />
                  <Stat label="Within 7 days" value={counts.week} />
                  <Stat label="Confirmed go" value={counts.go} tone={counts.go ? 'ok' : ''} />
                  <Stat label="SpaceX" value={counts.spacex} />
                </div>
                <div className="col" style={{ gap: 5 }}>
                  {top.map(([name, n]) => (
                    <div key={name} className="prov-row">
                      <span className="trunc">{name}</span>
                      <div className="meter"><i style={{ width: `${(n / max) * 100}%` }} /></div>
                      <span className="num">{n}</span>
                    </div>
                  ))}
                </div>
                <Src of={live} />
              </div>
            );
          }}
        </Gate>
      </Panel>

      <Panel
        title="Launch schedule"
        code="LCH-03"
        of={live}
        flush
        className="l12 m6"
      >
        <div className="pad" style={{ borderBottom: '1px solid var(--line)' }}>
          <div className="chips scroll" style={{ margin: 0, padding: 0 }}>
            {chips.map((c) => (
              <button key={c.id} className={`chip ${filter === c.id ? 'on' : ''}`} aria-pressed={filter === c.id} onClick={() => setFilter(c.id)}>
                {c.label} <span className="faint">{live.data ? counts[c.id] : ''}</span>
              </button>
            ))}
          </div>
        </div>
        <Gate of={live} isEmpty={() => !list.length} empty="No launches match this filter.">
          {() => (
            <div className="list">
              {list.map((l) => (
                <button key={l.id} className="li launch-li" onClick={() => setOpen(l.id)}>
                  <div className="launch-when">
                    <div className="num">{F.dateShort(l.net, 'UTC')}</div>
                    <div className="num faint">{F.utcClock(l.net, false)}Z</div>
                  </div>
                  <div className="grow">
                    <div className="t">{l.name}</div>
                    <div className="m trunc">{l.provider} · {l.pad}{l.location ? `, ${l.location}` : ''}</div>
                  </div>
                  <div className="right" style={{ flex: 'none' }}>
                    <div className="num" style={{ fontSize: 'var(--fs-sm)' }}><Countdown t={l.net} now={now} /></div>
                    <span className={`tag ${statusTone(l.statusAbbrev)}`} style={{ marginTop: 3 }}>{l.statusAbbrev || '—'}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Gate>
        <div className="pad"><Src of={live} /></div>
      </Panel>
      {detail && <Detail l={detail} onClose={() => setOpen(null)} />}
    </div>
  );
}
