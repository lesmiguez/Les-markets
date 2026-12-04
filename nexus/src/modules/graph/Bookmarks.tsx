import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../core/store';
import { go } from '../../core/router';
import { rel, stamp } from '../../core/format';
import { toDD } from '../../core/geo';
import { palette, useSettings } from '../../core/settings';
import { bookmarks, entityKey, openDossier, type Bookmark } from '../../core/dossier';
import { bookmarkRef, ensureNode, nodeForRef } from '../../core/knowledge';
import { ConfirmBtn, Icon, Sheet, toast, useSize } from '../../ui';
import { addRefToBoard } from './Board';

function patch(b: Bookmark, p: Partial<Bookmark>) {
  const k = entityKey(b);
  bookmarks.set((list) => list.map((x) => (entityKey(x) === k ? { ...x, ...p } : x)));
}

/** Equirectangular plot of bookmarked places. World outlines load on demand. */
function PlaceMap({ items, selected, onSelect }: { items: Bookmark[]; selected?: string; onSelect: (k: string) => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const cv = useRef<HTMLCanvasElement>(null);
  const [land, setLand] = useState<[number, number][][] | null>(null);
  const s = useSettings();
  useEffect(() => { let on = true; void import('../../viz/world').then((m) => on && setLand(m.landRings)); return () => { on = false; }; }, []);
  const h = Math.round(size.w / 2);
  useEffect(() => {
    const c = cv.current;
    if (!c || !size.w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr; c.height = h * dpr;
    const ctx = c.getContext('2d')!;
    const p = palette();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, h);
    const X = (lon: number) => ((lon + 180) / 360) * size.w, Y = (lat: number) => ((90 - lat) / 180) * h;
    if (land) {
      ctx.fillStyle = p.bg3; ctx.strokeStyle = p.line2; ctx.lineWidth = 0.5;
      for (const ring of land) {
        ctx.beginPath();
        ring.forEach(([lon, lat], i) => (i ? ctx.lineTo(X(lon), Y(lat)) : ctx.moveTo(X(lon), Y(lat))));
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
    ctx.strokeStyle = p.line; ctx.beginPath(); ctx.moveTo(0, h / 2 + 0.5); ctx.lineTo(size.w, h / 2 + 0.5); ctx.stroke();
    for (const b of items) {
      const on = entityKey(b) === selected;
      ctx.beginPath(); ctx.arc(X(b.lon!), Y(b.lat!), on ? 5 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = on ? p.tx0 : p.ac; ctx.fill();
      if (on) { ctx.strokeStyle = p.ac; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(X(b.lon!), Y(b.lat!), 9, 0, Math.PI * 2); ctx.stroke(); }
    }
  }, [items, selected, land, size.w, h, s.theme, s.accent]);
  const pick = (e: React.MouseEvent) => {
    const r = cv.current!.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best: Bookmark | null = null, bd = 18;
    for (const b of items) { const d = Math.hypot(((b.lon! + 180) / 360) * size.w - x, ((90 - b.lat!) / 180) * h - y); if (d < bd) { bd = d; best = b; } }
    if (best) onSelect(entityKey(best));
  };
  return <div className="bm-map" ref={ref}><canvas ref={cv} style={{ width: size.w, height: h }} onClick={pick} role="img" aria-label={`Map of ${items.length} bookmarked places`} /></div>;
}

function Detail({ b }: { b: Bookmark }) {
  const [tags, setTags] = useState((b.tags ?? []).join(', '));
  useEffect(() => setTags((b.tags ?? []).join(', ')), [entityKey(b)]); // eslint-disable-line
  const ref = bookmarkRef(b);
  const node = nodeForRef(ref);
  return (
    <div className="col">
      <div className="row"><span className="tag ac">{b.kind}</span>{b.source && <span className="src">{b.source}</span>}</div>
      <div className="bm-title">{b.title}</div>
      {b.subtitle && <div className="dim">{b.subtitle}</div>}
      <dl className="kv">
        {b.time !== undefined && <><dt>When</dt><dd>{stamp(b.time)} · {rel(b.time)}</dd></>}
        {b.lat !== undefined && b.lon !== undefined && <><dt>Where</dt><dd className="num">{toDD(b.lat, b.lon, 3)}</dd></>}
        {Object.entries(b.facts ?? {}).slice(0, 8).map(([k, v]) => <span key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{String(v)}</dd></span>)}
        <dt>Saved</dt><dd>{stamp(b.savedAt)}</dd>
      </dl>
      <label className="field"><span>Your note</span>
        <textarea className="ta" rows={4} value={b.note ?? ''} placeholder="Why did you save this? What should you check later?" onChange={(e) => patch(b, { note: e.target.value })} />
      </label>
      <label className="field"><span>Tags (comma separated)</span>
        <input className="inp" value={tags} placeholder="watch, family, travel" onChange={(e) => { setTags(e.target.value); patch(b, { tags: [...new Set(e.target.value.split(',').map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean))] }); }} />
      </label>
      <div className="row wrap">
        <button className="btn pri sm" onClick={() => openDossier(b)}>Open full details</button>
        <button className="btn sm" onClick={() => { const id = node?.id ?? ensureNode(ref); if (id) { toast(node ? 'Already on the graph' : 'Added to the graph'); go(`graph/node/${id}`); } }}><Icon name="graph" size={12} />{node ? 'Show on graph' : 'Add to graph'}</button>
        <button className="btn sm" onClick={() => { const id = addRefToBoard(ref); toast('Added to the canvas'); go(`graph/canvas/${id}`); }}>Add to canvas</button>
        {b.url && /^https?:\/\//.test(b.url) && <a className="btn sm" href={b.url} target="_blank" rel="noreferrer noopener">Source<Icon name="ext" size={12} /></a>}
      </div>
      <ConfirmBtn onConfirm={() => { bookmarks.set((l) => l.filter((x) => entityKey(x) !== entityKey(b))); go('graph/bookmarks', true); toast('Bookmark removed'); }}>Remove bookmark</ConfirmBtn>
    </div>
  );
}

export default function Bookmarks({ selected, width }: { selected: string; width: number }) {
  const list = useStore(bookmarks);
  const [kind, setKind] = useState('');
  const [tag, setTag] = useState('');
  const [q, setQ] = useState('');
  const wide = width >= 760;
  const kinds = useMemo(() => [...new Set(list.map((b) => b.kind))].sort(), [list]);
  const tags = useMemo(() => [...new Set(list.flatMap((b) => b.tags ?? []))].sort(), [list]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return list.filter((b) => (!kind || b.kind === kind) && (!tag || (b.tags ?? []).includes(tag)) && (!t || `${b.title} ${b.subtitle ?? ''} ${b.note ?? ''} ${(b.tags ?? []).join(' ')}`.toLowerCase().includes(t)));
  }, [list, kind, tag, q]);
  const cur = list.find((b) => entityKey(b) === selected);
  const placed = shown.filter((b) => Number.isFinite(b.lat) && Number.isFinite(b.lon));
  const open = (k: string) => go(`graph/bookmarks/${encodeURIComponent(k)}`);

  if (!list.length) {
    return (
      <div className="state" style={{ minHeight: 320 }}>
        <b>No bookmarks yet</b>
        When you open an earthquake, storm, launch, satellite or any other item in NEXUS, tap its bookmark button. It is kept here with your notes, even after it drops off the live feeds.
        <button className="btn sm" onClick={() => go('intel')}>Open the world map</button>
      </div>
    );
  }
  const body = (
    <div className="bm-list">
      <div className="bm-filters">
        <div className="gr-search"><Icon name="search" size={14} /><input className="inp" value={q} placeholder="Filter bookmarks" aria-label="Filter bookmarks" onChange={(e) => setQ(e.target.value)} /></div>
        <div className="chips">
          <button className={`chip ${!kind ? 'on' : ''}`} onClick={() => setKind('')}>All {list.length}</button>
          {kinds.map((k) => <button key={k} className={`chip ${kind === k ? 'on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(kind === k ? '' : k)}>{k} {list.filter((b) => b.kind === k).length}</button>)}
        </div>
        {tags.length > 0 && <div className="chips">{tags.map((t) => <button key={t} className={`chip ${tag === t ? 'on' : ''}`} aria-pressed={tag === t} onClick={() => setTag(tag === t ? '' : t)}>#{t}</button>)}</div>}
      </div>
      {placed.length > 0 && <PlaceMap items={placed} selected={selected} onSelect={open} />}
      <div className="list">
        {shown.map((b) => (
          <button key={entityKey(b)} className={`li nb-row ${entityKey(b) === selected ? 'cur' : ''}`} onClick={() => open(entityKey(b))}>
            <span className="tag">{b.kind}</span>
            <span className="grow">
              <div className="t trunc">{b.title}</div>
              <div className="m trunc">{b.time ? rel(b.time) : `saved ${rel(b.savedAt)}`}{b.note ? ` · ${b.note}` : b.subtitle ? ` · ${b.subtitle}` : ''}</div>
            </span>
            {(b.tags ?? []).slice(0, 2).map((t) => <span key={t} className="faint mono" style={{ fontSize: 10 }}>#{t}</span>)}
          </button>
        ))}
        {!shown.length && <div className="state" style={{ minHeight: 100 }}><b>No bookmarks match</b></div>}
      </div>
    </div>
  );
  return (
    <div className={`bm ${wide ? 'wide' : ''}`}>
      {body}
      {wide && <aside className="bm-side">{cur ? <Detail b={cur} /> : <div className="state" style={{ minHeight: 200 }}><b>Bookmark</b>Select one to read it, add a note or put it on the graph.</div>}</aside>}
      {!wide && cur && <Sheet title="Bookmark" onClose={() => go('graph/bookmarks', true)}><Detail b={cur} /></Sheet>}
    </div>
  );
}
