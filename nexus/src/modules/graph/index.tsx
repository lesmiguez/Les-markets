import { useEffect, useRef, useState } from 'react';
import './graph.css';
import './knowledge.css';
import { go } from '../../core/router';
import { exportKnowledge, importKnowledge, knowledgeMarkdown, knowledgeReady, searchStats } from '../../core/knowledge';
import { Icon, Sheet, Tabs, downloadFile, toast, useSize } from '../../ui';
import GraphView from './GraphView';
import BoardView from './Board';
import Notebooks from './Notebooks';
import Bookmarks from './Bookmarks';
import Databases from './Databases';
import Search from './Search';

type Tab = 'graph' | 'canvas' | 'notes' | 'bookmarks' | 'db' | 'search';
const TABS: { id: Tab; label: string }[] = [
  { id: 'graph', label: 'Graph' }, { id: 'canvas', label: 'Canvas' }, { id: 'notes', label: 'Notebooks' },
  { id: 'bookmarks', label: 'Bookmarks' }, { id: 'db', label: 'Databases' }, { id: 'search', label: 'Search' },
];

/** `#/graph/<nodeId>` (the original deep link) still opens that node on the graph. */
export function parseSub(sub: string): { tab: Tab; a: string; b: string } {
  const [head = '', ...rest] = sub.split('/');
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  if (head === 'canvas' || head === 'notes' || head === 'db') return { tab: head, a: rest[0] ?? '', b: rest[1] ?? '' };
  if (head === 'bookmarks' || head === 'search') return { tab: head, a: dec(rest.join('/')), b: '' };
  if (head === 'node') return { tab: 'graph', a: rest[0] ?? '', b: '' };
  return { tab: 'graph', a: head, b: '' };
}

function DataSheet({ onClose }: { onClose: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const st = searchStats();
  const day = new Date().toISOString().slice(0, 10);
  return (
    <Sheet title="Knowledge base" onClose={onClose}>
      <div className="col">
        <dl className="kv">
          <dt>Graph nodes</dt><dd>{st.node}</dd><dt>Notebook pages</dt><dd>{st.page}</dd>
          <dt>Bookmarks</dt><dd>{st.bookmark}</dd><dt>Table rows</dt><dd>{st.row}</dd>
        </dl>
        <div className="row wrap">
          <button className="btn" onClick={() => downloadFile(`nexus-knowledge-${day}.json`, JSON.stringify(exportKnowledge()), 'application/json')}><Icon name="download" size={13} />Export everything (JSON)</button>
          <button className="btn" onClick={() => downloadFile(`nexus-knowledge-${day}.md`, knowledgeMarkdown(), 'text/markdown')}><Icon name="download" size={13} />Export as Markdown</button>
          <button className="btn" onClick={() => file.current?.click()}><Icon name="upload" size={13} />Import a JSON export</button>
          <input ref={file} type="file" accept=".json,application/json" className="hide" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void f.text().then((t) => { const r = importKnowledge(JSON.parse(t)); toast(`Imported: ${r.added} added, ${r.replaced} updated`); onClose(); }).catch((err) => toast(`Import failed: ${err.message}`, true));
          }} />
        </div>
        <div className="src">Everything here is stored only in this browser on this device. The JSON export holds the graph, canvases, notebooks, tables and bookmarks and can be imported again; importing merges by item and never deletes. The Markdown export is a readable copy for other apps and cannot be imported back.</div>
      </div>
    </Sheet>
  );
}

export default function GraphModule({ sub }: { sub: string }) {
  const [ready, setReady] = useState(false);
  const [data, setData] = useState(false);
  const [ref, size] = useSize<HTMLDivElement>();
  useEffect(() => { let on = true; void knowledgeReady.then(() => on && setReady(true), () => on && setReady(true)); return () => { on = false; }; }, []);
  const { tab, a, b } = parseSub(sub);
  const w = size.w || (typeof window !== 'undefined' ? window.innerWidth : 360);

  return (
    <div className="kn" ref={ref}>
      <div className="kn-top">
        <Tabs value={tab} tabs={TABS} onChange={(t) => go(t === 'graph' ? 'graph' : `graph/${t}`)} />
        <button className="ibtn" aria-label="Export or import the knowledge base" title="Export / import" onClick={() => setData(true)}><Icon name="download" /></button>
      </div>
      <div className={`kn-body kn-${tab}`}>
        {tab === 'graph' ? <GraphView nodeId={a} />
          : !ready ? <div className="state"><b>Loading your knowledge base…</b></div>
          : tab === 'canvas' ? <BoardView boardId={a} />
          : tab === 'notes' ? <Notebooks pageId={a} width={w} />
          : tab === 'bookmarks' ? <Bookmarks selected={a} width={w} />
          : tab === 'db' ? <Databases tableId={a} rowId={b} width={w} />
          : <Search initial={a} width={w} />}
      </div>
      {data && <DataSheet onClose={() => setData(false)} />}
    </div>
  );
}
