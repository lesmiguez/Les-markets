/**
 * Minimal Node runtime declarations.
 *
 * This project has no dependencies, including no `@types/node`. Rather than
 * pull in a 3 MB type package for the handful of Node APIs the server uses,
 * the surface is declared here explicitly.
 *
 * That has a useful side effect: this file *is* the inventory of what the
 * server touches outside the standard web platform. If it grows, the server
 * has taken on a new runtime dependency, and that should be a deliberate
 * decision rather than an accident.
 *
 * Web-platform globals (fetch, AbortController, URL, console, timers) are not
 * declared here — they come from the DOM lib and exist in Node 18+ as well.
 */

declare module 'node:http' {
  export interface IncomingHttpHeaders {
    [key: string]: string | string[] | undefined
    host?: string
    'content-type'?: string
  }

  export interface IncomingMessage {
    readonly url?: string
    readonly method?: string
    readonly headers: IncomingHttpHeaders
    on(event: 'data', listener: (chunk: Uint8Array) => void): this
    on(event: 'end', listener: () => void): this
    on(event: 'error', listener: (err: Error) => void): this
    destroy(error?: Error): void
    readonly socket: { readonly remoteAddress?: string; readonly encrypted?: boolean }
  }

  export interface ServerResponse {
    readonly headersSent: boolean
    writeHead(statusCode: number, headers?: Record<string, string | number>): this
    setHeader(name: string, value: string | number | readonly string[]): this
    end(chunk?: string): void
    on(event: string, listener: (...args: unknown[]) => void): this
    write(chunk: string): boolean
  }

  export interface Server {
    listen(port: number, host: string, listener?: () => void): this
    close(callback?: () => void): this
  }

  export function createServer(
    handler: (req: IncomingMessage, res: ServerResponse) => void,
  ): Server
}

declare module 'node:fs' {
  export function createReadStream(path: string): {
    pipe<T>(destination: T): T
    on(event: string, listener: (...args: unknown[]) => void): void
  }
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function existsSync(path: string): boolean
  export function readdirSync(
    path: string,
    options: { withFileTypes: true },
  ): Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>
  export function watch(
    path: string,
    options: { recursive?: boolean },
    listener: (event: string, filename: string | null) => void,
  ): { close(): void }
}

declare module 'node:fs/promises' {
  export interface Stats {
    isFile(): boolean
    isDirectory(): boolean
    readonly size: number
  }
  export interface Dirent {
    readonly name: string
    isDirectory(): boolean
    isFile(): boolean
  }

  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function readFile(path: string): Promise<Uint8Array & { length: number }>
  export function writeFile(path: string, data: string, encoding?: 'utf8'): Promise<void>
  export function stat(path: string): Promise<Stats>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
  export function rename(from: string, to: string): Promise<void>
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function readdir(path: string): Promise<string[]>
}

declare module 'node:path' {
  interface PathModule {
    join(...segments: string[]): string
    resolve(...segments: string[]): string
    dirname(path: string): string
    basename(path: string, ext?: string): string
    extname(path: string): string
    normalize(path: string): string
    readonly sep: string
  }
  const path: PathModule
  export default path
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}

declare module 'node:crypto' {
  export function randomUUID(): string
  export interface Hash {
    update(data: string | Uint8Array, inputEncoding?: 'utf8'): Hash
    digest(encoding: 'hex' | 'base64'): string
  }
  export function createHash(algorithm: string): Hash
  export interface Hmac {
    update(data: string | Uint8Array, inputEncoding?: 'utf8'): Hmac
    digest(): Uint8Array
    digest(encoding: 'hex' | 'base64' | 'base64url'): string
  }
  export function createHmac(algorithm: string, key: string | Uint8Array): Hmac
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean
}

declare module 'node:child_process' {
  export interface ChildProcess {
    kill(signal?: string): boolean
    on(event: string, listener: (...args: unknown[]) => void): this
    once(event: string, listener: (...args: unknown[]) => void): this
    /** `null` while the child is still running. */
    readonly exitCode: number | null
    readonly stdout: { on(event: 'data', listener: (chunk: Uint8Array) => void): void } | null
    readonly stderr: { on(event: 'data', listener: (chunk: Uint8Array) => void): void } | null
  }
  export function spawn(
    command: string,
    args?: readonly string[],
    options?: {
      cwd?: string
      env?: Record<string, string | undefined>
      stdio?: string | Array<string | null>
    },
  ): ChildProcess
}

/**
 * Only what the access-gate end-to-end test needs: a throwaway listener on port
 * 0, so the OS names a free port rather than the test guessing one.
 */
declare module 'node:net' {
  export interface AddressInfo {
    address: string
    family: string
    port: number
  }
  export interface NetServer {
    listen(port: number, host: string, listener: () => void): NetServer
    address(): AddressInfo | string | null
    close(callback?: () => void): NetServer
    once(event: string, listener: (...args: unknown[]) => void): NetServer
  }
  export function createServer(): NetServer
}

declare module 'node:test' {
  type TestFn = () => void | Promise<void>
  export function test(name: string, fn: TestFn): void
  export function describe(name: string, fn: () => void): void
  export function it(name: string, fn: TestFn): void
  export function before(fn: TestFn): void
  export function beforeEach(fn: TestFn): void
  export function after(fn: TestFn): void
  export function afterEach(fn: TestFn): void
}

declare module 'node:assert/strict' {
  /**
   * A predicate that inspects the thrown value. Returning true accepts it;
   * asserting inside it reports the specific mismatch, which is what makes
   * "the wrong error was thrown" a readable failure rather than a boolean one.
   */
  type ErrorPredicate = (err: unknown) => boolean

  interface Assert {
    (value: unknown, message?: string): asserts value
    equal(actual: unknown, expected: unknown, message?: string): void
    notEqual(actual: unknown, expected: unknown, message?: string): void
    deepEqual(actual: unknown, expected: unknown, message?: string): void
    ok(value: unknown, message?: string): asserts value
    throws(fn: () => unknown, expected?: ErrorPredicate | RegExp | string): void
    match(value: string, pattern: RegExp, message?: string): void
    doesNotMatch(value: string, pattern: RegExp, message?: string): void
    doesNotThrow(fn: () => unknown, message?: string): void
    rejects(
      fn: (() => Promise<unknown>) | Promise<unknown>,
      expected?: ErrorPredicate | RegExp | string,
    ): Promise<void>
    fail(message?: string): never
  }
  const assert: Assert
  export default assert
}

declare module 'node:timers/promises' {
  export function setTimeout<T = void>(delay?: number, value?: T): Promise<T>
  export function setImmediate<T = void>(value?: T): Promise<T>
}

/** Node globals the server relies on. */
declare const process: {
  readonly env: Record<string, string | undefined>
  readonly argv: string[]
  readonly execPath: string
  exit(code?: number): never
  on(event: string, listener: (...args: unknown[]) => void): void
}

declare const Buffer: {
  byteLength(input: string, encoding?: string): number
  concat(list: Uint8Array[]): { toString(encoding: 'utf8'): string }
  from(input: string, encoding?: string): Uint8Array
}
