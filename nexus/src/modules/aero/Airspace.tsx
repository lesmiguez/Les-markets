import { useMemo, useState } from 'react';
import { useSource } from '../../core/data';
import { useLocation } from '../../core/location';
import { bearingDeg, distanceKm, compassPoint } from '../../core/geo';
import * as F from '../../core/format';
import { aircraft, type Aircraft } from '../../sources/space';
import { Panel, Gate, Src, Stat, useNow } from '../../ui';

interface Contact extends Aircraft {
  rangeKm: number;
  bearing: number;
}

/** Plan-position scope centred on the observer, north up. */
function Scope({ contacts, radiusKm, selected, onSelect }: { contacts: Contact[]; radiusKm: number; selected: string | null; onSelect: (icao: string | null) => void }) {
  const S = 300, c = S / 2, R = c - 16;
  const rings = [0.25, 0.5, 0.75, 1];
  return (
    <svg viewBox={`0 0 ${S} ${S}`} className="scope" role="img" aria-label={`Aircraft within ${Math.round(radiusKm)} kilometres, north up`} onClick={() => onSelect(null)}>
      {rings.map((f) => (
        <circle key={f} cx={c} cy={c} r={R * f} className={f === 1 ? 'rim' : 'ring'} />
      ))}
      {Array.from({ length: 36 }, (_, i) => {
        const a = (i * 10 * Math.PI) / 180;
        const r0 = i % 9 === 0 ? R - 8 : R - 4;
        return <line key={i} x1={c + r0 * Math.sin(a)} y1={c - r0 * Math.cos(a)} x2={c + R * Math.sin(a)} y2={c - R * Math.cos(a)} className="tk" />;
      })}
      <line x1={c} y1={c - R} x2={c} y2={c + R} className="ring" />
      <line x1={c - R} y1={c} x2={c + R} y2={c} className="ring" />
      {[['N', 0], ['E', 90], ['S', 180], ['W', 270]].map(([l, az]) => {
        const a = ((az as number) * Math.PI) / 180;
        return (
          <text key={l} x={c + (R + 9) * Math.sin(a)} y={c - (R + 9) * Math.cos(a) + 3.5} textAnchor="middle" className={l === 'N' ? 'card n' : 'card'}>
            {l}
          </text>
        );
      })}
      {rings.slice(0, 3).map((f) => (
        <text key={f} x={c + 3} y={c - R * f - 2} className="tick">
          {F.dist(radiusKm * f, 0).v}
        </text>
      ))}
      <circle cx={c} cy={c} r={2.5} className="me" />
      {contacts.filter((a) => a.rangeKm <= radiusKm).map((a) => {
        const r = (a.rangeKm / radiusKm) * R;
        const t = (a.bearing * Math.PI) / 180;
        const x = c + r * Math.sin(t), y = c - r * Math.cos(t);
        const sel = a.icao === selected;
        return (
          <g key={a.icao} transform={`translate(${x.toFixed(1)},${y.toFixed(1)})`} className={`ac ${sel ? 'sel' : ''} ${a.onGround ? 'gnd' : ''}`} onClick={(e) => (e.stopPropagation(), onSelect(a.icao))}>
            <circle r={11} fill="transparent" />
            {a.track !== null ? <path d="M0,-6 4,5 0,2.5 -4,5Z" transform={`rotate(${a.track})`} /> : <rect x={-2.5} y={-2.5} width={5} height={5} />}
            {sel && <text x={8} y={-7} className="tick peak">{a.callsign || a.icao}</text>}
          </g>
        );
      })}
    </svg>
  );
}

export function Airspace() {
  const live = useSource(aircraft);
  const { loc } = useLocation();
  const now = useNow(10_000);
  const [sel, setSel] = useState<string | null>(null);
  const contacts = useMemo<Contact[]>(
    () =>
      (live.data?.aircraft ?? [])
        .map((a) => ({ ...a, rangeKm: distanceKm(loc.lat, loc.lon, a.lat, a.lon), bearing: bearingDeg(loc.lat, loc.lon, a.lat, a.lon) }))
        .sort((a, b) => a.rangeKm - b.rangeKm),
    [live.data, loc.lat, loc.lon],
  );
  const picked = contacts.find((a) => a.icao === sel);
  const airborne = contacts.filter((a) => !a.onGround);
  const unavailable = live.data === undefined && (live.status === 'error' || live.status === 'unconfigured');
  return (
    <div className="deck">
      <Panel title="Air picture" code="AIR-01" of={live} className={unavailable ? 'l12 m6' : 'l5 m3'}>
        <Gate of={live} lines={4}>
          {(d) => (
            <div className="col" style={{ alignItems: 'center' }}>
              <Scope contacts={contacts} radiusKm={d.radiusKm} selected={sel} onSelect={setSel} />
              <div className="src center">
                {F.qs(F.dist(d.radiusKm, 0))} radius around {loc.name} · state vectors from {F.utcClock(d.time)}Z ({F.rel(d.time, now)})
              </div>
            </div>
          )}
        </Gate>
        {unavailable && (
          <div className="col" style={{ marginTop: 8 }}>
            <div className="note warn">{live.src.note}</div>
            <div className="note">
              NEXUS queries OpenSky directly from this browser. If your network or OpenSky’s anonymous quota blocks that, the fix is a self-hosted gateway that relays the request. NEXUS has a gateway URL setting reserved for this, but the aircraft feed is not routed through it yet. No aircraft are shown until real state vectors arrive.
            </div>
            <Src of={live} />
          </div>
        )}
      </Panel>

      {!unavailable && (<>
      <Panel title={picked ? picked.callsign || picked.icao.toUpperCase() : 'Summary'} code="AIR-02" of={live} className="l3 m3">
        <Gate of={live}>
          {() =>
            picked ? (
              <dl className="kv">
                <dt>ICAO24</dt>
                <dd>{picked.icao.toUpperCase()}</dd>
                <dt>Registered in</dt>
                <dd>{picked.country}</dd>
                <dt>Range / bearing</dt>
                <dd>{F.qs(F.dist(picked.rangeKm))} · {picked.bearing.toFixed(0)}° {compassPoint(picked.bearing)}</dd>
                <dt>Altitude</dt>
                <dd>{picked.onGround ? 'on ground' : picked.alt === null ? '—' : F.qs(F.len(picked.alt))}</dd>
                <dt>Ground speed</dt>
                <dd>{picked.velocity === null ? '—' : `${F.qs(F.speed(picked.velocity * 3.6))} · ${Math.round(picked.velocity * 1.94384)} kt`}</dd>
                <dt>Track</dt>
                <dd>{picked.track === null ? '—' : `${picked.track.toFixed(0)}° ${compassPoint(picked.track)}`}</dd>
                <dt>Vertical rate</dt>
                <dd>{picked.vrate === null ? '—' : `${F.signed(picked.vrate * 196.85, 0)} ft/min`}</dd>
                <dt>Squawk</dt>
                <dd className={picked.squawk && ['7500', '7600', '7700'].includes(picked.squawk) ? 'crit' : ''}>{picked.squawk ?? '—'}</dd>
              </dl>
            ) : (
              <div className="col">
                <div className="stats">
                  <Stat label="Contacts" value={contacts.length} />
                  <Stat label="Airborne" value={airborne.length} />
                  <Stat label="Nearest" value={contacts[0] ? F.dist(contacts[0].rangeKm).v : '—'} unit={contacts[0] ? F.dist(contacts[0].rangeKm).u : undefined} />
                </div>
                <div className="src">Tap a contact on the scope or in the list for details.</div>
              </div>
            )
          }
        </Gate>
      </Panel>

      <Panel title="Contacts" code="AIR-03" of={live} flush className="l4 m6">
        <Gate of={live} isEmpty={() => !contacts.length} empty="No aircraft are reporting in range right now.">
          {() => (
            <div className="scroll-y" style={{ maxHeight: 420 }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Callsign</th>
                    <th className="r">Range</th>
                    <th className="r">Brg</th>
                    <th className="r">Alt</th>
                    <th className="r">Trk</th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.slice(0, 80).map((a) => (
                    <tr key={a.icao} className={`click ${a.icao === sel ? 'sel' : ''}`} onClick={() => setSel(a.icao)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(a.icao)}>
                      <td>{a.callsign || <span className="faint">{a.icao}</span>}</td>
                      <td className="r">{F.dist(a.rangeKm).v}</td>
                      <td className="r dim">{a.bearing.toFixed(0)}°</td>
                      <td className="r">{a.onGround ? 'GND' : a.alt === null ? '—' : F.len(a.alt).v}</td>
                      <td className="r dim">{a.track === null ? '—' : a.track.toFixed(0) + '°'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Gate>
        <div className="pad"><Src of={live} /></div>
      </Panel>
      </>)}
    </div>
  );
}
