/**
 * HTTP plumbing shared by the live adapters.
 *
 * Handles the three things that break upstream integrations in practice:
 * requests that hang, providers that rate-limit, and transient 5xx responses.
 * Nothing here is vendor-specific.
 */

import { ProviderError } from '../types.ts'

export interface FetchOptions {
  timeoutMs?: number
  retries?: number
  headers?: Record<string, string>
  provider: string
  /** What the caller loses if this fails — surfaced to the user. */
  impact?: string
  signal?: AbortSignal
}

const DEFAULT_TIMEOUT = 12_000

/** Simple token-bucket limiter — SEC caps requests at 10/second. */
export class RateLimiter {
  private queue: Array<() => void> = []
  private tokens: number
  private readonly capacity: number
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(perSecond: number) {
    this.capacity = perSecond
    this.tokens = perSecond
  }

  async acquire(): Promise<void> {
    if (this.tokens > 0) {
      this.tokens--
      return
    }
    this.start()
    await new Promise<void>((resolve) => this.queue.push(resolve))
  }

  private start(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      this.tokens = this.capacity
      while (this.tokens > 0 && this.queue.length > 0) {
        this.tokens--
        this.queue.shift()?.()
      }
      if (this.queue.length === 0) {
        clearInterval(this.timer as ReturnType<typeof setInterval>)
        this.timer = null
      }
    }, 1000)
    // Do not hold the process open for a rate limiter.
    ;(this.timer as unknown as { unref?: () => void }).unref?.()
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export async function fetchJson<T>(url: string, options: FetchOptions): Promise<T> {
  const retries = options.retries ?? 2
  let lastError: unknown

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT)
    const onAbort = (): void => controller.abort()
    options.signal?.addEventListener('abort', onAbort)

    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json', ...options.headers },
        signal: controller.signal,
      })

      if (response.status === 429) {
        // Respect Retry-After where the provider supplies it.
        const retryAfter = Number(response.headers.get('retry-after') ?? '1')
        if (attempt < retries) {
          await sleep(Math.min(8000, (Number.isFinite(retryAfter) ? retryAfter : 1) * 1000))
          continue
        }
        throw new ProviderError({
          code: 'rate_limited',
          message: `${options.provider} rate limit reached.`,
          provider: options.provider,
          impact: options.impact ?? 'Data will refresh on the next scheduled poll.',
        })
      }

      if (response.status >= 500 && attempt < retries) {
        await sleep(300 * 2 ** attempt)
        continue
      }

      if (!response.ok) {
        throw new ProviderError({
          code: `http_${response.status}`,
          message: `${options.provider} returned ${response.status} ${response.statusText}.`,
          provider: options.provider,
          impact: options.impact ?? 'This panel cannot be displayed.',
          retryable: response.status >= 500,
        })
      }

      return (await response.json()) as T
    } catch (err) {
      lastError = err
      if (err instanceof ProviderError) throw err
      const aborted = err instanceof DOMException && err.name === 'AbortError'
      if (aborted && options.signal?.aborted) throw err
      if (attempt < retries) {
        await sleep(300 * 2 ** attempt)
        continue
      }
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
    }
  }

  throw new ProviderError({
    code: 'network',
    message: `${options.provider} is unreachable: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    provider: options.provider,
    impact: options.impact ?? 'This panel cannot be displayed.',
    cause: lastError,
  })
}

export async function fetchText(url: string, options: FetchOptions): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT)
  try {
    const response = await fetch(url, {
      headers: { accept: 'text/plain, text/csv, */*', ...options.headers },
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new ProviderError({
        code: `http_${response.status}`,
        message: `${options.provider} returned ${response.status}.`,
        provider: options.provider,
        impact: options.impact ?? 'This panel cannot be displayed.',
      })
    }
    return await response.text()
  } catch (err) {
    if (err instanceof ProviderError) throw err
    throw new ProviderError({
      code: 'network',
      message: `${options.provider} is unreachable.`,
      provider: options.provider,
      impact: options.impact ?? 'This panel cannot be displayed.',
      cause: err,
    })
  } finally {
    clearTimeout(timer)
  }
}

/** Minimal CSV parser for the Treasury par-yield files. */
export function parseCsv(text: string): Array<Record<string, string>> {
  const lines = text.trim().split(/\r?\n/)
  if (lines.length < 2) return []
  const headers = splitCsvLine(lines[0] as string)
  const rows: Array<Record<string, string>> = []
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i] as string)
    if (cells.length === 1 && cells[0] === '') continue
    const row: Record<string, string> = {}
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? ''
    })
    rows.push(row)
  }
  return rows
}

function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (char === ',' && !inQuotes) {
      out.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  out.push(current.trim())
  return out
}
