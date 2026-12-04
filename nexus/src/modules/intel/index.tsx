import { useEffect, useMemo, useState } from 'react';
import './intel.css';
import { CATS, SIGNIFICANCE_RULES, useIntel, type IntelCat, type IntelEvent } from '../../sources/intel';
import { countryCentroid } from '../../viz/world';
import { freshness, type Live } from '../../core/data';
import { useLocation } from '../../core/location';
import { useStore } from '../../core/store';
import { useSource } from '../../core/data';
import { openDossier, useDossier, recents, entityKey } from '../../core/dossier';
import { REGIONS, distanceKm } from '../../core/geo';
import { dist, qs, rel, utcStamp } from '../../core/format';
import { go } from '../../core/router';
import { aurora, stormTracks } from '../../sources/planet';
import { entityFromIntel, placeEntity, parseGlobeRoute, KIND_LABEL } from '../../dossier/entity';
import { Panel, Seg, Icon, Empty, Stat, Src, useNow, useSize } from '../../ui';
import { WorldMap, type Marker } from './WorldMap';
import { Globe } from './Globe';
import { Timeline, REPLAY_TRAIL } from './Timeline';
import { applyFilters, catDef, catOn, catVar, CAT_SHAPE, DEFAULT_FILTERS, filters, RECENCY, SIG_LABEL, sigClass, type IntelFilters, type Shape } from './filters';

const ROW_CAP = 150;

function Glyph({ shape, color }: { shape: Shape; color: string }) {
  const d: Record<Shape, string> = {
    circle: 'M5 1.2a3.800 3.800 0 1 0 0 7.600a3.800 3.800 0 1 0 0-7.600Z',
    ring: 'M5 1.2a3.800 3.800 0 1 0 0 7.600a3.800 3.800 0 1 0 0-7.600Z',
    diamond: 'M5 .8 9.200 5 5 9.200 .8 5Z',
    square: 'M1.500 1.500h7v7h-7Z',
    tri: 'M5 1 9.200 8.500H.8Z',
    cross: 'M1.500 1.500l7 7M8.500 1.500l-7 7',
  };
  const solid = shape !== 'ring' && shape !== 'cross';
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ flex: 'none' }}>
      <path d={d[shape]} fill={solid ? color : 'none'} fillOpacity={0.35} stroke={color} strokeWidth={shape === 'cross' ? 1.800 : 1.200} strokeLinecap="round" />
    </svg>
  );
}

function Pips({ sig }: { sig: number }) {
  return (
    <span className={`pips ${sigClass(sig)}`} role="img" aria-label={`Significance ${sig} of 4, ${SIG_LABEL[sig]}`}>
      {[1, 2, 3, 4].map((n) => <i key={n} className={n <= sig ? 'on' : ''} />)}
    </span>
  );
}

const patch = (p: Partial<IntelFilters>) => filters.set((f) => ({ ...f, ...p }));

function FilterBar({ f, counts, text, setText, unlocated }: { f: IntelFilters; counts: Record<IntelCat, number>; text: string; setText: (s: string) => void; unlocated: number }) {
  const allOn = CATS.every((c) => catOn(f, c.id));
  const dirty = !allOn || f.region !== 'all' || f.recency !== DEFAULT_FILTERS.recency || f.minSig !== 1 || !!text;
  return (
    <Panel
      title="Layers & filters"
      code="INT-02"
      actions={dirty ? <button className="btn sm" onClick={() => (filters.set({ ...DEFAULT_FILTERS, sort: f.sort }), setText(''))}>Reset</button> : undefined}
    >
      <div className="col" style={{ gap: 10 }}>
        <div className="chips" role="group" aria-label="Category layers">
          {CATS.map((c) => {
            const on = catOn(f, c.id);
            return (
              <button key={c.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => patch({ cats: { ...f.cats, [c.id]: !on } })} title={SIGNIFICANCE_RULES[c.id]} style={on ? { color: 'var(--tx0)', borderColor: 'var(--line3)', background: 'var(--bg3)' } : undefined}>
                <Glyph shape={CAT_SHAPE[c.id]} color={on ? catVar(c.id) : 'var(--tx3)'} />
                {c.label}
                <span className="num faint">{counts[c.id]}</span>
              </button>
            );
          })}
          <button className="chip" onClick={() => patch({ cats: allOn ? Object.fromEntries(CATS.map((c) => [c.id, false])) : {} })}>{allOn ? 'None' : 'All'}</button>
        </div>
        <div className="intel-filters">
          <label className="field">
            <span>Region</span>
            <select className="sel" value={f.region} onChange={(e) => patch({ region: e.target.value })}>
              <option value="all">Worldwide</option>
              <option value="near">Near me</option>
              {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          {f.region === 'near' && (
            <label className="field">
              <span>Radius</span>
              <select className="sel" value={f.radiusKm} onChange={(e) => patch({ radiusKm: +e.target.value })}>
                {[100, 250, 500, 1000, 2500, 5000].map((r) => <option key={r} value={r}>{qs(dist(r, 0))}</option>)}
              </select>
            </label>
          )}
          <div className="field">
            <span>Recency</span>
            <Seg value={f.recency} options={RECENCY} onChange={(v) => patch({ recency: v })} label="Recency" />
          </div>
          <div className="field">
            <span>Min. significance</span>
            <Seg value={String(f.minSig) as '1' | '2' | '3' | '4'} options={[{ v: '1', l: '1+' }, { v: '2', l: '2+' }, { v: '3', l: '3+' }, { v: '4', l: '4' }]} onChange={(v) => patch({ minSig: +v as 1 | 2 | 3 | 4 })} label="Minimum significance" />
          </div>
          <label className="field intel-search">
            <span>Search</span>
            <input className="inp" type="search" value={text} placeholder="Title, source, text" onChange={(e) => setText(e.target.value)} />
          </label>
        </div>
        {unlocated > 0 && <div className="src">{unlocated} ITEMS WITHOUT A POSITION ARE HIDDEN BY THE REGION FILTER (HEADLINES AND ADVISORIES CARRY NO COORDINATES).</div>}
      </div>
    </Panel>
  );
}

function Row({ e, sel, onPick, now }: { e: IntelEvent; sel: boolean; onPick: () => void; now: number }) {
  const located = e.lat !== undefined && e.lon !== undefined;
  return (
    <button className={`li intel-row ${sel ? 'cur' : ''}`} onClick={onPick} aria-current={sel ? 'true' : undefined}>
      <span className="intel-bar" style={{ background: catVar(e.cat) }} />
      <div className="grow">
        <div className="t intel-title">{e.title}</div>
        <div className="m row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span style={{ color: catVar(e.cat) }}>{catDef(e.cat).label.toUpperCase()}</span>
          <span>{rel(e.time, now)}</span>
          <span className="from-m">{utcStamp(e.time)}</span>
          <span className="trunc" style={{ maxWidth: 150 }}>{e.source}</span>
          {!located && <span className="faint" title="No coordinates published — list only">NO FIX</span>}
        </div>
      </div>
      <Pips sig={e.sig} />
    </button>
  );
}

function Feeds({ feeds }: { feeds: Live<any>[] }) {
  useNow(30_000);
  return (
    <Panel title="Feeds" code="INT-05" onRefresh={() => feeds.forEach((f) => f.refresh())}>
      <div className="col" style={{ gap: 8 }}>
        <div className="intel-feeds">
          {feeds.map((f) => {
            const fr = freshness(f.src, f);
            const n = Array.isArray(f.data) ? f.data.length : f.data?.recent?.length ?? f.data?.alerts?.length ?? null;
            return (
              <div key={f.src.id} className="intel-feed">
                <div className="grow">
                  <div className="row" style={{ gap: 6 }}>
                    <span className={`fresh ${fr.cls}`}><i /></span>
                    <span className="trunc" style={{ fontSize: 'var(--fs-sm)' }}>{f.src.label}</span>
                    {n !== null && <span className="num faint" style={{ fontSize: 'var(--fs-xs)' }}>{n}</span>}
                  </div>
                  <div className="src trunc">
                    <a href={f.src.home} target="_blank" rel="noreferrer noopener">{f.src.provider}</a>
                  </div>
                  {f.status === 'error' && <div className="src crit" style={{ whiteSpace: 'normal' }}>{f.error}</div>}
                </div>
                <span className={`fresh ${fr.cls}`} style={{ flex: 'none' }}>{fr.label}</span>
                <button className="ibtn" onClick={f.refresh} disabled={f.loading} aria-label={`Retry ${f.src.label}`} title={f.src.note ?? 'Refresh'}>
                  <Icon name="refresh" />
                </button>
              </div>
            );
          })}
        </div>
        <div className="note">
          <b className="lbl">Coverage limits</b>
          <div style={{ marginTop: 3 }}>
            Maritime shows NWS marine and coastal products only. Live vessel positions (AIS) and Cloudflare Radar traffic data need keyed or server-side access and are not included. Aircraft tracking lives in the Orbital module. Headlines and vulnerability entries carry no coordinates, so they appear in the list but not on the map.
          </div>
        </div>
      </div>
    </Panel>
  );
}

