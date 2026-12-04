/**
 * A small Markdown renderer that builds React elements directly. No HTML is ever
 * parsed or injected, so anything typed or imported into a page is inert text.
 *
 * Supported: headings, paragraphs, bold / italic / strike / inline code, links
 * (http, https, mailto only), [[wiki links]], bullet / numbered / task lists with
 * nesting, block quotes, fenced code, tables and horizontal rules.
 */
import { Fragment, type ReactNode } from 'react';

export interface MdHandlers {
  /** A [[wiki link]] was activated. */
  onWiki?: (target: string) => void;
  /** Does the wiki target exist? Missing targets are styled differently. */
  wikiExists?: (target: string) => boolean;
  /** A task checkbox on the given source line was toggled. */
  onTask?: (line: number, checked: boolean) => void;
}

const SAFE_URL = /^(https?:\/\/|mailto:)[^\s<>"']+$/i;

function inline(text: string, h: MdHandlers, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Order matters: code first so its contents are never re-interpreted.
  const re = /(`[^`\n]+`)|(\[\[[^\]\n]+\]\])|(\[[^\]\n]+\]\([^)\s]+\))|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\s][^*\n]*\*)|(_[^_\s][^_\n]*_)|(https?:\/\/[^\s<>)\]]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyBase}-${i++}`;
    if (m[1]) out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else if (m[2]) {
      const [target, shown] = tok.slice(2, -2).split('|');
      const t = target.trim();
      const exists = h.wikiExists ? h.wikiExists(t) : true;
      out.push(
        <button key={key} type="button" className={`md-wiki ${exists ? '' : 'missing'}`} title={exists ? `Open “${t}”` : `“${t}” does not exist yet — tap to create it`} onClick={() => h.onWiki?.(t)}>
          {(shown ?? t).trim()}
        </button>,
      );
    } else if (m[3]) {
      const mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok)!;
      out.push(SAFE_URL.test(mm[2]) ? <a key={key} href={mm[2]} target="_blank" rel="noreferrer noopener">{mm[1]}</a> : `${mm[1]} (${mm[2]})`);
    } else if (m[4]) out.push(<strong key={key}>{inline(tok.slice(2, -2), h, key)}</strong>);
    else if (m[5]) out.push(<s key={key}>{inline(tok.slice(2, -2), h, key)}</s>);
    else if (m[6] || m[7]) out.push(<em key={key}>{inline(tok.slice(1, -1), h, key)}</em>);
    else if (m[8]) {
      // Trailing punctuation belongs to the sentence, not the address.
      const url = tok.replace(/[.,;:!?]+$/, '');
      out.push(<a key={key} href={url} target="_blank" rel="noreferrer noopener">{url}</a>);
      if (url.length < tok.length) out.push(tok.slice(url.length));
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

interface ListItem {
  indent: number;
  ordered: boolean;
  text: string;
  line: number;
  task: boolean | null;
}
const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;

function renderList(items: ListItem[], h: MdHandlers, key: string): ReactNode {
  // Build nesting from indentation: deeper items become a child list of the item before them.
  const base = items[0].indent;
  const groups: { item: ListItem; children: ListItem[] }[] = [];
  for (const it of items) {
    if (it.indent <= base || !groups.length) groups.push({ item: it, children: [] });
    else groups[groups.length - 1].children.push(it);
  }
  const Tag = items[0].ordered ? 'ol' : 'ul';
  return (
    <Tag key={key} className={groups.some((g) => g.item.task !== null) ? 'md-tasks' : undefined}>
      {groups.map((g, i) => (
        <li key={i} className={g.item.task !== null ? 'task' : undefined}>
          {g.item.task !== null && <input type="checkbox" checked={g.item.task} aria-label={g.item.text} readOnly={!h.onTask} onChange={(e) => h.onTask?.(g.item.line, e.target.checked)} />}
          <span className={g.item.task ? 'done' : undefined}>{inline(g.item.text, h, `${key}-${i}`)}</span>
          {g.children.length > 0 && renderList(g.children, h, `${key}-${i}c`)}
        </li>
      ))}
    </Tag>
  );
}

const splitRow = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

export function Markdown({ source, ...h }: { source: string } & MdHandlers) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const key = `b${i}`;
    if (!l.trim()) { i++; continue; }
    const fence = /^\s*(```|~~~)\s*([\w+-]*)\s*$/.exec(l);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      out.push(<pre key={key} data-lang={fence[2] || undefined}><code>{body.join('\n')}</code></pre>);
      continue;
    }
    const hd = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (hd) {
      const level = hd[1].length;
      const Tag = `h${level}` as 'h1';
      out.push(<Tag key={key}>{inline(hd[2], h, key)}</Tag>);
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push(<hr key={key} />); i++; continue; }
    if (/^\s*>/.test(l)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(<blockquote key={key}><Markdown source={body.join('\n')} wikiExists={h.wikiExists} onWiki={h.onWiki} /></blockquote>);
      continue;
    }
    if (l.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const head = splitRow(l);
      const align = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left')) as ('left' | 'right' | 'center')[];
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
      out.push(
        <div className="md-table" key={key}>
          <table>
            <thead><tr>{head.map((c, j) => <th key={j} style={{ textAlign: align[j] }}>{inline(c, h, `${key}h${j}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{head.map((_, j) => <td key={j} style={{ textAlign: align[j] }}>{inline(r[j] ?? '', h, `${key}r${ri}c${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (LIST_RE.test(l)) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const m = LIST_RE.exec(lines[i]);
        if (m) {
          items.push({ indent: m[1].replace(/\t/g, '  ').length, ordered: /\d/.test(m[2]), text: m[4], line: i, task: m[3] === undefined ? null : m[3] !== ' ' });
          i++;
        } else if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length) {
          // Lazy continuation of the previous item.
          items[items.length - 1].text += ' ' + lines[i].trim();
          i++;
        } else break;
      }
      out.push(renderList(items, h, key));
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*>|\s*(```|~~~))/.test(lines[i]) && !LIST_RE.test(lines[i])) para.push(lines[i++]);
    out.push(
      <p key={key}>
        {para.map((t, j) => <Fragment key={j}>{j > 0 && <br />}{inline(t, h, `${key}p${j}`)}</Fragment>)}
      </p>,
    );
  }
  return <>{out}</>;
}

/** Headings of a document, for an outline. */
export function outline(source: string): { level: number; text: string; line: number }[] {
  const out: { level: number; text: string; line: number }[] = [];
  let fenced = false;
  source.split('\n').forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fenced = !fenced;
    const m = !fenced && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (m) out.push({ level: m[1].length, text: m[2].replace(/[*_`]/g, ''), line: i });
  });
  return out;
}

/** Flip the task checkbox on one source line. */
export function toggleTask(source: string, line: number, checked: boolean): string {
  const lines = source.split('\n');
  if (lines[line] !== undefined) lines[line] = lines[line].replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\]/, `$1[${checked ? 'x' : ' '}]`);
  return lines.join('\n');
}
