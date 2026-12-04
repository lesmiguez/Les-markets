import { beforeAll, describe, expect, it } from 'vitest';
import { addNotebook, addPage, addTable, backlinks, databases, exportKnowledge, importKnowledge, notebooks, parseCsv, patchPage, patchTable, resolveLink, searchLocal, toCsv, tokenize, wikiLinks, MAX_REVISIONS } from './knowledge';

describe('tokenize', () => {
  it('lower-cases, strips accents and splits on punctuation', () => {
    expect(tokenize('Café-Racer, 146.520 MHz!')).toEqual(['cafe', 'racer', '146', '520', 'mhz']);
    expect(tokenize('  ')).toEqual([]);
  });
});

describe('csv', () => {
  it('round-trips quotes, commas and line breaks', () => {
    const rows = [['Name', 'Note'], ['Ann "AJ" Lee', 'a, b'], ['Bo', 'line 1\nline 2']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
  it('reads CRLF, a BOM and skips blank lines', () => {
    expect(parseCsv('﻿a,b\r\n1,2\r\n\r\n3,\r\n')).toEqual([['a', 'b'], ['1', '2'], ['3', '']]);
  });
});

describe('wiki links', () => {
  it('extracts targets and ignores the shown text', () => {
    expect(wikiLinks('See [[Alpha]] and [[ Beta page |that one]], not [single].')).toEqual(['Alpha', 'Beta page']);
  });
});

describe('notebooks, tables and search', () => {
  let book = '', a = '', b = '';
  beforeAll(() => {
    book = addNotebook('Test book');
    a = addPage(book, 'Battery chemistry', 'Lithium iron phosphate cells tolerate cold poorly. See [[Solar charging]].');
    b = addPage(book, 'Solar charging', 'An MPPT controller feeds the battery bank.');
    const t = addTable('Contacts', [{ name: 'Name', type: 'text' }, { name: 'Callsign', type: 'text' }]);
    patchTable(t, (x) => ({ ...x, rows: [{ id: 'r1', created: 1, updated: 1, cells: { [x.columns[0].id]: 'Zebediah Quark', [x.columns[1].id]: 'K7ZQX' } }] }));
  });

  it('resolves links and backlinks case-insensitively', () => {
    expect(resolveLink('solar CHARGING')?.id).toBe(b);
    expect(backlinks('Solar charging').map((p) => p.id)).toEqual([a]);
    expect(resolveLink('nope')).toBeNull();
  });

  it('finds by whole word and by prefix, ranking title hits first', () => {
    const r = searchLocal('battery');
    expect(r.map((x) => x.id)).toContain(a);
    expect(r[0].title).toBe('Battery chemistry');
    expect(r[0].route).toBe(`graph/notes/${a}`);
    expect(searchLocal('batt').some((x) => x.title === 'Battery chemistry')).toBe(true);
    expect(searchLocal('phosph')[0].kind).toBe('page');
  });

  it('requires every term and returns nothing for an empty query', () => {
    expect(searchLocal('battery zzzz')).toEqual([]);
    expect(searchLocal('   ')).toEqual([]);
    expect(searchLocal('mppt battery').map((x) => x.id)).toEqual([b]);
  });

  it('indexes table rows and sees later edits', () => {
    const hit = searchLocal('k7zqx')[0];
    expect(hit.kind).toBe('row');
    expect(hit.title).toBe('Zebediah Quark');
    patchPage(b, { body: 'Now mentions a heliostat.' });
    expect(searchLocal('heliostat').map((x) => x.id)).toEqual([b]);
    expect(searchLocal('mppt')).toEqual([]);
  });

  it('respects the limit', () => {
    expect(searchLocal('battery', 1)).toHaveLength(1);
  });

  it('keeps a bounded page history', () => {
    for (let i = 0; i < MAX_REVISIONS + 4; i++) patchPage(a, { body: `revision ${i}` }, true);
    const p = notebooks.get().pages.find((x) => x.id === a)!;
    expect(p.history.length).toBe(MAX_REVISIONS);
    expect(p.body).toBe(`revision ${MAX_REVISIONS + 3}`);
  });

  it('exports and re-imports without duplicating or deleting', () => {
    const bundle = JSON.parse(JSON.stringify(exportKnowledge()));
    const pages = notebooks.get().pages.length, tables = databases.get().tables.length;
    const r = importKnowledge(bundle);
    expect(r.added).toBe(0);
    expect(notebooks.get().pages.length).toBe(pages);
    expect(databases.get().tables.length).toBe(tables);
    expect(() => importKnowledge({ app: 'something-else' })).toThrow();
  });
});
