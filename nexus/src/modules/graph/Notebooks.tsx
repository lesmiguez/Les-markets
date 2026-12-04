import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../core/store';
import { go } from '../../core/router';
import { rel, stamp } from '../../core/format';
import { notebooks, addNotebook, addPage, patchPage, removePage, removeNotebook, backlinks, wikiLinks, resolveLink, linkCandidates, ensureNode, nodeForRef, type Page } from '../../core/knowledge';
import { ConfirmBtn, Icon, Seg, Sheet, downloadFile, toast } from '../../ui';
import { Markdown, outline, toggleTask } from './md';

const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page';
export const pageMarkdown = (p: Page) => `# ${p.title}\n\n${p.tags.length ? `Tags: ${p.tags.map((t) => `#${t}`).join(' ')}\n\n` : ''}${p.body}\n`;

const STARTER = `# Welcome to your notebook

Write in **Markdown**. Switch between *Write* and *Preview* at the top.

## Things to try

- [ ] Tick this box in Preview
- [ ] Type two square brackets to link to another page, like [[Ideas]]
- [ ] Add a tag in the page details

## A table

| Item | Qty | Notes |
| --- | ---: | --- |
| Radio | 2 | spare battery each |
| Power bank | 1 | 20 Ah |

> Everything here is stored on this device only.
`;

/** Insert text at the caret, optionally wrapping the selection. */
function surround(ta: HTMLTextAreaElement, before: string, after = '', placeholder = ''): { value: string; from: number; to: number } {
  const { selectionStart: a, selectionEnd: b, value } = ta;
  const sel = value.slice(a, b) || placeholder;
  return { value: value.slice(0, a) + before + sel + after + value.slice(b), from: a + before.length, to: a + before.length + sel.length };
}
function prefixLines(ta: HTMLTextAreaElement, prefix: string): { value: string; from: number; to: number } {
  const { selectionStart: a, selectionEnd: b, value } = ta;
  const start = value.lastIndexOf('\n', a - 1) + 1;
  const endIdx = value.indexOf('\n', b);
  const end = endIdx < 0 ? value.length : endIdx;
  const block = value.slice(start, end).split('\n').map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : prefix + l)).join('\n');
  return { value: value.slice(0, start) + block + value.slice(end), from: start, to: start + block.length };
}

function Editor({ page }: { page: Page }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [ac, setAc] = useState<{ q: string; at: number } | null>(null);
  const [acSel, setAcSel] = useState(0);
  const cands = useMemo(() => {
    if (!ac) return [];
    const q = ac.q.toLowerCase();
    const seen = new Set<string>();
    return linkCandidates()
      .filter((c) => c.id !== page.id && c.title.toLowerCase().includes(q) && !seen.has(c.title.toLowerCase()) && seen.add(c.title.toLowerCase()))
      .sort((a, b) => +b.title.toLowerCase().startsWith(q) - +a.title.toLowerCase().startsWith(q) || a.title.localeCompare(b.title))
      .slice(0, 6);
  }, [ac, page.id]);

  const apply = (r: { value: string; from: number; to: number }) => {
    patchPage(page.id, { body: r.value });
    requestAnimationFrame(() => { ta.current?.focus(); ta.current?.setSelectionRange(r.from, r.to); });
  };
  const detect = (el: HTMLTextAreaElement) => {
    const before = el.value.slice(0, el.selectionStart);
    const m = /\[\[([^\]\n|]*)$/.exec(before);
    setAc(m ? { q: m[1], at: before.length - m[1].length } : null);
    setAcSel(0);
  };
  const pick = (title: string) => {
    const el = ta.current;
    if (!el || !ac) return;
    const after = el.value.slice(el.selectionStart).replace(/^\]\]/, '');
    const value = el.value.slice(0, ac.at) + title + ']]' + after;
    const pos = ac.at + title.length + 2;
    setAc(null);
    apply({ value, from: pos, to: pos });
  };
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (ac && (cands.length || ac.q)) {
      if (e.key === 'ArrowDown') { e.preventDefault(); return setAcSel((i) => Math.min(cands.length, i + 1)); }
      if (e.key === 'ArrowUp') { e.preventDefault(); return setAcSel((i) => Math.max(0, i - 1)); }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(cands[acSel]?.title ?? ac.q); }
      if (e.key === 'Escape') { e.stopPropagation(); return setAc(null); }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); return apply(surround(el, '**', '**', 'bold')); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') { e.preventDefault(); return apply(surround(el, '*', '*', 'italic')); }
    if (e.key === 'Tab') { e.preventDefault(); return apply(surround(el, '  ')); }
    if (e.key === 'Enter' && !e.shiftKey) {
      // Continue the current list item, or end the list on an empty one.
      const start = el.value.lastIndexOf('\n', el.selectionStart - 1) + 1;
      const line = el.value.slice(start, el.selectionStart);
      const m = /^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/.exec(line);
      if (m && el.selectionStart === el.selectionEnd) {
        e.preventDefault();
        if (!m[4].trim()) {
          const value = el.value.slice(0, start) + el.value.slice(el.selectionStart);
          return apply({ value, from: start, to: start });
        }
        const num = /^\d+/.exec(m[2]);
        const next = `\n${m[1]}${num ? `${+num[0] + 1}${m[2].slice(num[0].length)}` : m[2]} ${m[3] ? '[ ] ' : ''}`;
        const value = el.value.slice(0, el.selectionStart) + next + el.value.slice(el.selectionEnd);
        const pos = el.selectionStart + next.length;
        return apply({ value, from: pos, to: pos });
      }
    }
  };
  const tool = (fn: (el: HTMLTextAreaElement) => { value: string; from: number; to: number }) => () => ta.current && apply(fn(ta.current));

  return (
    <div className="nb-edit">
      <div className="nb-tools" role="toolbar" aria-label="Formatting">
        <button className="ibtn" title="Heading" aria-label="Heading" onClick={tool((el) => prefixLines(el, '## '))}><b>H</b></button>
        <button className="ibtn" title="Bold (Ctrl+B)" aria-label="Bold" onClick={tool((el) => surround(el, '**', '**', 'bold'))}><b>B</b></button>
        <button className="ibtn" title="Italic (Ctrl+I)" aria-label="Italic" onClick={tool((el) => surround(el, '*', '*', 'italic'))}><i>I</i></button>
        <button className="ibtn" title="Bullet list" aria-label="Bullet list" onClick={tool((el) => prefixLines(el, '- '))}><Icon name="list" size={14} /></button>
        <button className="ibtn" title="Checklist" aria-label="Checklist" onClick={tool((el) => prefixLines(el, '- [ ] '))}><Icon name="check" size={14} /></button>
        <button className="ibtn" title="Code" aria-label="Code" onClick={tool((el) => (el.value.slice(el.selectionStart, el.selectionEnd).includes('\n') ? surround(el, '```\n', '\n```') : surround(el, '`', '`', 'code')))}><span className="mono">{'<>'}</span></button>
        <button className="ibtn" title="Table" aria-label="Table" onClick={tool((el) => surround(el, '\n| Column | Column |\n| --- | --- |\n| ', ' |  |\n', 'value'))}><Icon name="grid" size={14} /></button>
        <button className="ibtn" title="Link to a page or node" aria-label="Link to a page or node" onClick={() => { const el = ta.current; if (!el) return; const r = surround(el, '[['); apply(r); setTimeout(() => ta.current && detect(ta.current), 30); }}><Icon name="link" size={14} /></button>
        <span className="grow" />
        <span className="src num">{page.body.trim() ? page.body.trim().split(/\s+/).length : 0} words</span>
      </div>
      {ac && (
        <div className="nb-ac" role="listbox" aria-label="Link suggestions">
          {cands.map((c, i) => (
            <button key={`${c.kind}${c.id}`} role="option" aria-selected={i === acSel} className={i === acSel ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(c.title); }}>
              <span className="tag">{c.kind}</span><span className="trunc">{c.title}</span>
            </button>
          ))}
          {ac.q.trim() && !cands.some((c) => c.title.toLowerCase() === ac.q.trim().toLowerCase()) && (
            <button role="option" aria-selected={acSel === cands.length} className={acSel === cands.length ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(ac.q.trim()); }}>
              <span className="tag ac">new</span><span className="trunc">Link to “{ac.q.trim()}” (created when you open it)</span>
            </button>
          )}
          {!ac.q.trim() && !cands.length && <span className="src" style={{ padding: 8 }}>Type a page or node name</span>}
        </div>
      )}
      <textarea
        ref={ta}
        className="nb-ta"
        value={page.body}
        spellCheck
        placeholder={'Write here. Markdown works: # heading, **bold**, - list, - [ ] task, [[link to another page]]'}
        aria-label="Page text"
        onChange={(e) => { patchPage(page.id, { body: e.target.value }); detect(e.target); }}
        onKeyDown={onKey}
        onClick={(e) => detect(e.currentTarget)}
        onBlur={() => setTimeout(() => setAc(null), 120)}
      />
    </div>
  );
}

function Context({ page, onOpen, onOpenTitle, onJump }: { page: Page; onOpen: (id: string) => void; onOpenTitle: (t: string) => void; onJump?: (line: number) => void }) {
  const back = backlinks(page.title, page.id);
  const outs = [...new Set(wikiLinks(page.body))];
  const heads = outline(page.body);
  const [hist, setHist] = useState<number | null>(null);
  const [tags, setTags] = useState(page.tags.join(', '));
  useEffect(() => setTags(page.tags.join(', ')), [page.id]); // eslint-disable-line
  const node = nodeForRef(`page:${page.id}`);
  const rev = hist !== null ? page.history[hist] : null;
  return (
    <div className="nb-ctx col">
      <label className="field"><span>Tags (comma separated)</span>
        <input className="inp" value={tags} placeholder="research, power" onChange={(e) => { setTags(e.target.value); patchPage(page.id, { tags: [...new Set(e.target.value.split(',').map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean))] }); }} />
      </label>
      <div className="row wrap">
        <button className={`btn sm ${page.pinned ? 'on' : ''}`} onClick={() => patchPage(page.id, { pinned: !page.pinned })}><Icon name="pin" size={12} />{page.pinned ? 'Pinned' : 'Pin'}</button>
        <button className="btn sm" onClick={() => { const id = node?.id ?? ensureNode(`page:${page.id}`); if (id) { toast(node ? 'Already on the graph' : 'Added to the graph'); go(`graph/node/${id}`); } }}><Icon name="graph" size={12} />{node ? 'Show on graph' : 'Add to graph'}</button>
        <button className="btn sm" onClick={() => downloadFile(`${slug(page.title)}.md`, pageMarkdown(page), 'text/markdown')}><Icon name="download" size={12} />Markdown</button>
      </div>
      {heads.length > 1 && (
        <section>
          <div className="lbl">Outline</div>
          <div className="nb-outline">
            {heads.map((h) => <button key={h.line} style={{ paddingLeft: (h.level - 1) * 10 }} className="trunc" onClick={() => onJump?.(h.line)}>{h.text}</button>)}
          </div>
        </section>
      )}
      <section>
        <div className="lbl">Links from this page · {outs.length}</div>
        {!outs.length && <div className="src">None. Type [[ in the text to link a page or graph node.</div>}
        <div className="nb-links">
          {outs.map((t) => {
            const r = resolveLink(t);
            return <button key={t} className={`md-wiki ${r ? '' : 'missing'}`} onClick={() => onOpenTitle(t)}>{t}{r?.kind === 'node' && <span className="tag" style={{ marginLeft: 6 }}>node</span>}</button>;
          })}
        </div>
      </section>
      <section>
        <div className="lbl">Pages that link here · {back.length}</div>
        {!back.length && <div className="src">No other page links to “{page.title}” yet.</div>}
        <div className="list">
          {back.map((p) => (
            <button className="li" key={p.id} onClick={() => onOpen(p.id)}>
              <span className="grow"><div className="t trunc">{p.title}</div><div className="m">{rel(p.updated)}</div></span><Icon name="chevR" />
            </button>
          ))}
        </div>
      </section>
      <section>
        <div className="row between"><div className="lbl">Earlier versions · {page.history.length}</div>
          <button className="btn sm" disabled={!page.body.trim() || page.history[0]?.body === page.body} onClick={() => { notebooks.set((s) => ({ ...s, pages: s.pages.map((p) => (p.id === page.id ? { ...p, history: [{ t: Date.now(), title: p.title, body: p.body }, ...p.history].slice(0, 8) } : p)) })); toast('Version saved'); }}>Save version</button>
        </div>
        {!page.history.length && <div className="src">A version is kept automatically when you edit after a 10-minute pause. The last 8 are stored.</div>}
        <div className="list">
          {page.history.map((h, i) => (
            <button className="li" key={h.t} onClick={() => setHist(i)}>
              <span className="grow"><div className="t num">{stamp(h.t)}</div><div className="m">{h.body.trim().split(/\s+/).length} words</div></span><Icon name="chevR" />
            </button>
          ))}
        </div>
      </section>
      <div className="src">CREATED {stamp(page.created)} · UPDATED {stamp(page.updated)}</div>
      <ConfirmBtn onConfirm={() => { removePage(page.id); go('graph/notes', true); toast('Page deleted'); }}>Delete page</ConfirmBtn>
      {rev && (
        <Sheet title={`Version · ${stamp(rev.t)}`} onClose={() => setHist(null)} wide
          actions={<button className="btn pri sm" onClick={() => { patchPage(page.id, { title: rev.title, body: rev.body }, true); setHist(null); toast('Version restored — the text you replaced was kept as a version'); }}>Restore this version</button>}>
          <div className="md"><h1>{rev.title}</h1><Markdown source={rev.body} /></div>
        </Sheet>
      )}
    </div>
  );
}

export default function Notebooks({ pageId, width }: { pageId: string; width: number }) {
  const s = useStore(notebooks);
  const [book, setBook] = useState<string>(() => s.pages.find((p) => p.id === pageId)?.book ?? s.books[0]?.id ?? '');
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [q, setQ] = useState('');
  const [info, setInfo] = useState(false);
  const [manage, setManage] = useState(false);
  const page = s.pages.find((p) => p.id === pageId);
  const three = width >= 1080;
  const two = width >= 640;

  useEffect(() => { if (page && page.book !== book) setBook(page.book); }, [page?.id]); // eslint-disable-line
  useEffect(() => { if (!s.books.some((b) => b.id === book) && s.books[0]) setBook(s.books[0].id); }, [s.books, book]);
  // A fresh page opens for writing; an existing one opens for reading on phones.
  useEffect(() => { setMode(!two && page?.body.trim() ? 'preview' : 'write'); setInfo(false); }, [pageId]); // eslint-disable-line

  const open = (id: string) => go(`graph/notes/${id}`);
  const create = (title = 'Untitled', inBook = book) => {
    let b = inBook;
    if (!s.books.some((x) => x.id === b)) b = addNotebook('Notebook');
    setBook(b);
    const id = addPage(b, title);
    open(id);
    return id;
  };
  const openTitle = (t: string) => {
    const r = resolveLink(t);
    if (r) return go(r.route);
    create(t, page?.book ?? book);
    toast(`Created “${t}”`);
  };

  const pages = useMemo(() => {
    const t = q.trim().toLowerCase();
    return s.pages
      .filter((p) => (t ? `${p.title} ${p.body} ${p.tags.join(' ')}`.toLowerCase().includes(t) : p.book === book))
      .sort((a, b) => +!!b.pinned - +!!a.pinned || b.updated - a.updated);
  }, [s.pages, book, q]);

  const list = (
    <div className="nb-list">
      <div className="nb-books">
        <select className="sel" value={book} aria-label="Notebook" onChange={(e) => { setBook(e.target.value); setQ(''); }}>
          {!s.books.length && <option value="">No notebooks yet</option>}
          {s.books.map((b) => <option key={b.id} value={b.id}>{b.name} ({s.pages.filter((p) => p.book === b.id).length})</option>)}
        </select>
        <button className="ibtn" aria-label="Manage notebooks" title="Manage notebooks" onClick={() => setManage(true)}><Icon name="more" /></button>
      </div>
      <div className="row" style={{ padding: '0 8px 8px', gap: 6 }}>
        <div className="gr-search grow"><Icon name="search" size={14} /><input className="inp" value={q} placeholder="Find in all notebooks" aria-label="Find pages" onChange={(e) => setQ(e.target.value)} /></div>
        <button className="btn sm pri" onClick={() => create()}><Icon name="plus" size={13} />Page</button>
      </div>
      {!s.books.length ? (
        <div className="state" style={{ minHeight: 180 }}>
          <b>No notebooks yet</b>
          A notebook holds pages of notes written in Markdown, linked to each other.
          <button className="btn pri sm" onClick={() => { const b = addNotebook('Field notebook'); setBook(b); const id = addPage(b, 'Welcome', STARTER); addPage(b, 'Ideas', 'Loose thoughts go here.\n\nBack to [[Welcome]].'); open(id); }}>Create a notebook with an example page</button>
          <button className="btn sm" onClick={() => create('Untitled', '')}>Create an empty notebook</button>
        </div>
      ) : !pages.length ? (
        <div className="state" style={{ minHeight: 140 }}><b>{q ? 'No pages match' : 'This notebook is empty'}</b>{!q && <button className="btn sm" onClick={() => create()}>New page</button>}</div>
      ) : (
        <div className="list">
          {pages.map((p) => (
            <button key={p.id} className={`li nb-row ${p.id === pageId ? 'cur' : ''}`} onClick={() => open(p.id)}>
              <span className="grow">
                <div className="t trunc">{p.pinned && <Icon name="pin" size={11} className="ac" />} {p.title || 'Untitled'}</div>
                <div className="m trunc">{rel(p.updated)}{q && ` · ${s.books.find((b) => b.id === p.book)?.name ?? ''}`}{p.tags.length ? ` · ${p.tags.map((t) => `#${t}`).join(' ')}` : ''}</div>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const ta = () => document.querySelector<HTMLTextAreaElement>('.nb-ta');
  const jump = (line: number) => {
    setMode('write');
    setInfo(false);
    setTimeout(() => {
      const el = ta();
      if (!el || !page) return;
      const pos = page.body.split('\n').slice(0, line).join('\n').length + (line ? 1 : 0);
      el.focus();
      el.setSelectionRange(pos, pos);
      el.scrollTop = Math.max(0, (line - 2) * 21);
    }, 60);
  };

  const preview = page && (
    <div className="md nb-prev">
      {page.body.trim() ? (
        <Markdown source={page.body} onWiki={openTitle} wikiExists={(t) => !!resolveLink(t)} onTask={(line, checked) => patchPage(page.id, { body: toggleTask(page.body, line, checked) })} />
      ) : <div className="state" style={{ minHeight: 160 }}><b>Empty page</b><button className="btn sm" onClick={() => setMode('write')}>Start writing</button></div>}
    </div>
  );

  const main = page ? (
    <div className="nb-main">
      <div className="nb-head">
        {!two && <button className="ibtn" aria-label="Back to pages" onClick={() => go('graph/notes')}><Icon name="chevL" /></button>}
        <input className="nb-title" value={page.title} aria-label="Page title" placeholder="Title" onChange={(e) => patchPage(page.id, { title: e.target.value })} />
        {!three && <Seg value={mode} onChange={setMode} label="Editor mode" options={[{ v: 'write', l: 'Write' }, { v: 'preview', l: 'Preview' }]} />}
        {!three && <button className="ibtn" aria-label="Page details" title="Page details: tags, links, versions" onClick={() => setInfo(true)}><Icon name="more" /></button>}
      </div>
      {three ? (
        <div className="nb-dual"><Editor page={page} />{preview}</div>
      ) : mode === 'write' ? <Editor page={page} /> : preview}
    </div>
  ) : (
    <div className="state nb-none">
      <b>{s.pages.length ? 'Select a page' : 'Research notebooks'}</b>
      {s.pages.length ? 'Pick a page from the list, or start a new one.' : 'Pages are written in Markdown and can link to each other with [[double brackets]].'}
      {s.books.length > 0 && <button className="btn pri sm" onClick={() => create()}><Icon name="plus" size={13} />New page</button>}
    </div>
  );

  return (
    <div className={`nb ${three ? 'three' : two ? 'two' : 'one'}`}>
      {(two || !page) && list}
      {(two || page) && main}
      {three && page && <aside className="nb-side"><Context page={page} onOpen={open} onOpenTitle={openTitle} onJump={jump} /></aside>}
      {!three && info && page && <Sheet title="Page details" onClose={() => setInfo(false)}><Context page={page} onOpen={(id) => { setInfo(false); open(id); }} onOpenTitle={(t) => { setInfo(false); openTitle(t); }} onJump={jump} /></Sheet>}
      {manage && <ManageBooks current={book} onClose={() => setManage(false)} onPick={(id) => { setBook(id); setManage(false); }} />}
    </div>
  );
}

function ManageBooks({ current, onClose, onPick }: { current: string; onClose: () => void; onPick: (id: string) => void }) {
  const s = useStore(notebooks);
  const [name, setName] = useState('');
  return (
    <Sheet title="Notebooks" onClose={onClose}>
      <div className="col">
        <div className="row">
          <input className="inp" value={name} placeholder="New notebook name" aria-label="New notebook name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { onPick(addNotebook(name)); setName(''); } }} />
          <button className="btn pri" disabled={!name.trim()} onClick={() => { onPick(addNotebook(name)); setName(''); }}>Create</button>
        </div>
        <div className="list">
          {s.books.map((b) => {
            const pages = s.pages.filter((p) => p.book === b.id);
            return (
              <div className="li" key={b.id}>
                <input className="inp" value={b.name} aria-label="Notebook name" onChange={(e) => notebooks.set((st) => ({ ...st, books: st.books.map((x) => (x.id === b.id ? { ...x, name: e.target.value } : x)) }))} />
                <span className="num faint" style={{ minWidth: 24, textAlign: 'right' }}>{pages.length}</span>
                <button className="ibtn" title="Export as Markdown" aria-label={`Export ${b.name} as Markdown`} onClick={() => downloadFile(`${slug(b.name)}.md`, pages.map(pageMarkdown).join('\n---\n\n'), 'text/markdown')}><Icon name="download" /></button>
                <ConfirmBtn onConfirm={() => removeNotebook(b.id)}>{pages.length ? `Delete +${pages.length}` : 'Delete'}</ConfirmBtn>
              </div>
            );
          })}
        </div>
        {!s.books.length && <div className="src">No notebooks yet.</div>}
        <div className="src">Current: {s.books.find((b) => b.id === current)?.name ?? '—'}. Deleting a notebook deletes its pages.</div>
      </div>
    </Sheet>
  );
}
