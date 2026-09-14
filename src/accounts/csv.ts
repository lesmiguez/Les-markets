/**
 * Reading a delimited export.
 *
 * Small and strict on purpose. A brokerage positions file is not a clean CSV:
 * it carries a preamble, a blank line, a header row, the data, then a trailer
 * of disclosure text that is not tabular at all. A naive `split(',')` mangles
 * every quoted description containing a comma — and fund names contain commas
 * constantly.
 *
 * So this implements enough of RFC 4180 to be correct about quoting, and
 * nothing more: no streaming, no type inference, no header normalisation
 * beyond trimming. Interpreting what the columns *mean* is
 * `formats.ts`'s job, and it needs the raw text to do it.
 */

export interface CsvTable {
  /** Header cells, trimmed, in file order. */
  headers: readonly string[]
  /** One entry per data row, aligned to `headers`. */
  rows: readonly CsvRow[]
}

export interface CsvRow {
  /** 1-based line number in the original file, for reporting. */
  line: number
  cells: readonly string[]
  /** Header → cell, for the columns that were present. */
  get(header: string): string | undefined
}

/**
 * Split one line into cells, honouring RFC 4180 quoting.
 *
 * `""` inside a quoted field is a literal quote. A quoted field may contain the
 * delimiter. Anything after a closing quote and before the next delimiter is
 * kept rather than discarded — malformed, but discarding it silently loses data
 * the reader may need in order to see what went wrong.
 */
export function splitLine(line: string, delimiter = ','): string[] {
  const cells: string[] = []
  let cell = ''
  let quoted = false

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]

    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        cell += char
      }
      continue
    }

    if (char === '"' && cell.trim().length === 0) {
      quoted = true
      cell = ''
      continue
    }
    if (char === delimiter) {
      cells.push(cell.trim())
      cell = ''
      continue
    }
    cell += char
  }

  cells.push(cell.trim())
  return cells
}

/**
 * Which delimiter this file uses.
 *
 * Guessed from the candidate that produces the most cells on the header line,
 * because a tab-separated export containing commas inside descriptions would
 * otherwise be read as one enormous column.
 */
export function detectDelimiter(line: string): string {
  const candidates = [',', '\t', ';', '|']
  let best = ','
  let bestCount = 0
  for (const candidate of candidates) {
    const count = splitLine(line, candidate).length
    if (count > bestCount) {
      best = candidate
      bestCount = count
    }
  }
  return best
}

/**
 * Whether a line looks like the header row of a table.
 *
 * A positions export opens with a title line and may carry a blank line before
 * the real header. The header is the first line with several non-empty cells,
 * none of which parses as a number — a data row always has numbers in it.
 */
function looksLikeHeader(cells: readonly string[]): boolean {
  const filled = cells.filter((c) => c.length > 0)
  if (filled.length < 3) return false
  return !filled.some((c) => /^[($]?-?[\d,]+\.?\d*[)%]?$/.test(c) && /\d/.test(c))
}

/**
 * Where the trailer starts.
 *
 * Brokerage exports append disclosure paragraphs after the data. Those lines
 * have far fewer cells than the header, so anything that collapses to one or
 * two cells after the table has begun is the trailer rather than a row.
 */
function isTrailer(cells: readonly string[], headerWidth: number): boolean {
  const filled = cells.filter((c) => c.length > 0)
  if (filled.length === 0) return true
  return filled.length <= Math.min(2, Math.floor(headerWidth / 2))
}

export interface ParseResult {
  table: CsvTable | null
  /** Lines discarded before the header, and the trailer, for reporting. */
  preamble: readonly string[]
  trailer: readonly string[]
  /** Why there is no table, when there is none. */
  problem?: string
}

/**
 * Parse a delimited export into a table.
 *
 * Never throws for content. A file that cannot be read as a table returns
 * `table: null` with a `problem` naming what was wrong, because "this is not a
 * positions export" is an answer the interface has to show rather than an
 * exception it has to catch.
 */
export function parseDelimited(text: string): ParseResult {
  // A BOM at the start of a file otherwise glues itself to the first header.
  const clean = text.replace(/^﻿/, '')
  const lines = clean.split(/\r\n|\r|\n/)

  if (lines.every((l) => l.trim().length === 0)) {
    return { table: null, preamble: [], trailer: [], problem: 'The file is empty.' }
  }

  const delimiter = detectDelimiter(
    lines.find((l) => l.trim().length > 0 && l.includes(',')) ??
      lines.find((l) => l.trim().length > 0) ??
      '',
  )

  const preamble: string[] = []
  let headerIndex = -1
  let headers: string[] = []

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] as string
    if (raw.trim().length === 0) {
      preamble.push(raw)
      continue
    }
    const cells = splitLine(raw, delimiter)
    if (looksLikeHeader(cells)) {
      headerIndex = i
      headers = cells
      break
    }
    preamble.push(raw)
  }

  if (headerIndex === -1) {
    return {
      table: null,
      preamble,
      trailer: [],
      problem: 'No header row was found. This does not look like a positions export.',
    }
  }

  const rows: CsvRow[] = []
  const trailer: string[] = []
  let inTrailer = false

  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    const raw = lines[i] as string
    const cells = splitLine(raw, delimiter)

    if (inTrailer || isTrailer(cells, headers.length)) {
      // Once the trailer starts it does not stop; a disclosure paragraph can
      // contain a line that happens to look tabular.
      if (raw.trim().length > 0) {
        inTrailer = true
        trailer.push(raw)
      }
      continue
    }

    rows.push(makeRow(i + 1, cells, headers))
  }

  return { table: { headers, rows }, preamble, trailer }
}

function makeRow(line: number, cells: readonly string[], headers: readonly string[]): CsvRow {
  const index = new Map<string, number>()
  headers.forEach((header, i) => {
    const key = header.trim().toLowerCase()
    if (key.length > 0 && !index.has(key)) index.set(key, i)
  })

  return {
    line,
    cells,
    get(header: string): string | undefined {
      const i = index.get(header.trim().toLowerCase())
      if (i === undefined) return undefined
      const value = cells[i]
      return value === undefined || value.length === 0 ? undefined : value
    },
  }
}
