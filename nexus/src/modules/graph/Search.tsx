import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { go } from '../../core/router';
import { searchLocal, searchStats, tokenize, SEARCH_KIND_LABEL, type SearchKind, type SearchResult } from '../../core/knowledge';
import { Icon } from '../../ui';

/** Wrap the parts of `text` that begin a word matching one of the query terms. */
export function highlight(text: string, terms: string[]): ReactNode {
  if (!terms.length || !text) return text;
  const out: ReactNode[] = [];
  const re = /[\p{L}\p{N}]+/gu;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    const word = tokenize(m[0])[0] ?? '';
    const t = terms.find((x) => word.startsWith(x));
    if (!t) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    const n = Math.min(m[0].length, t.length);
    out.push(<mark key={i++}>{m[0].slice(0, n)}</mark>);
    last = m.index + n;
  }
  out.push(text.slice(last));
  return out;
}

const ORDER: SearchKind[] = ['page', 'note', 'node', 'bookmark', 'row', 'waypoint', 'inventory', 'equipment', 'library', 'checklist'];

export default function Search({ initial, width }: { initial: string; width: number }) {
  const [q, setQ] = useState(initial);
  const [only, setOnly] = useState<SearchKind | ''>('');
  useEffect(() => { if (initial && initial !== q) setQ(initial); }, [initial]); // eslint-disable-line
  // Keep the address in step so a search can be linked to and survives a reload.
  useEffect(() => {
    const t = setTimeout(() => go(q.trim() ? `graph/search/${encodeURIComponent(q.trim())}` : 'graph/search', true), 250);
    return () => clearTimeout(t);
  }, [q]);
  const results = useMemo(() => searchLocal(q, 200), [q]);
  const stats = useMemo(() => searchStats(), [q]);
  const total = Object.values(stats).reduce((a, b) => a + b, 0);
  const terms = tokenize(q);
  const groups = useMemo(() => {
    const g = new Map<SearchKind, SearchResult[]>();
    for (const r of results) { if (only && r.kind !== only) continue; g.set(r.kind, [...(g.get(r.kind) ?? []), r]); }
    return ORDER.filter((k) => g.has(k)).map((k) => ({ kind: k, items: g.get(k)! }));
  }, [results, only]);
  const counts = useMemo(() => { const c = new Map<SearchKind, number>(); for (const r of results) c.set(r.kind, (c.get(r.kind) ?? 0) + 1); return c; }, [results]);
  const cols = width >= 1000 && groups.length > 1;

  return (
    <div className="ks">
      <div className="ks-bar">
        <div className="gr-search ks-in">
          <Icon name="search" size={16} />
          <input className="inp" autoFocus value={q} placeholder="Search everything saved on this device" aria-label="Search everything saved on this device" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) go(results[0].route); }} />
          {q && <span className="num faint">{results.length}</span>}
          {q && <button className="ibtn" aria-label="Clear search" onClick={() => { setQ(''); setOnly(''); }}><Icon name="close" size={13} /></button>}
        </div>
        {q.trim() && results.length > 0 && (
          <div className="chips">
            <button className={`chip ${!only ? 'on' : ''}`} onClick={() => setOnly('')}>All {results.length}</button>
            {ORDER.filter((k) => counts.has(k)).map((k) => <button key={k} className={`chip ${only === k ? 'on' : ''}`} aria-pressed={only === k} onClick={() => setOnly(only === k ? '' : k)}>{SEARCH_KIND_LABEL[k]} {counts.get(k)}</button>)}
          </div>
        )}
      </div>
      {!q.trim() ? (
        <div className="ks-idle">
          <div className="lbl">What search covers · {total} items on this device</div>
          <div className="ks-stats">
            {ORDER.map((k) => (
              <div key={k} className={stats[k] ? '' : 'zero'}><b className="num">{stats[k]}</b><span>{SEARCH_KIND_LABEL[k]}</span></div>
            ))}
          </div>
          <div className="src">Every word you type must match. A word also matches the start of longer words, so “batt” finds “battery”. Nothing leaves this device.</div>
        </div>
      ) : !results.length ? (
        <div className="state" style={{ minHeight: 200 }}><b>Nothing found</b>No saved item contains every word in “{q.trim()}”. Try fewer or shorter words.</div>
      ) : (
        <div className={`ks-res ${cols ? 'cols' : ''}`}>
          {groups.map((g) => (
            <section key={g.kind}>
              <div className="lbl">{SEARCH_KIND_LABEL[g.kind]} · {g.items.length}</div>
              <div className="list">
                {g.items.slice(0, only ? 200 : 8).map((r) => (
                  <button key={r.id} className="li" onClick={() => go(r.route)}>
                    <span className="grow">
                      <div className="t trunc">{highlight(r.title, terms)}</div>
                      {r.snippet && <div className="m ks-snip">{highlight(r.snippet, terms)}</div>}
                    </span>
                    <Icon name="chevR" />
                  </button>
                ))}
              </div>
              {!only && g.items.length > 8 && <button className="btn sm" onClick={() => setOnly(g.kind)}>Show all {g.items.length}</button>}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
