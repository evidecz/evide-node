import {
    EvideConnectionError,
    EvideError,
    EvideTimeoutError,
    parseRetryAfter,
} from './errors.js'
import { Page, PagePromise, type PaginationMeta } from './pagination.js'
import { APIPromise, type APIResponse } from './promise.js'
import { VERSION } from './version.js'

export { Page, PagePromise, type PaginationMeta } from './pagination.js'
export { APIPromise, type APIResponse } from './promise.js'

/** Per-call options. */
export interface RequestOptions {
    /**
     * The `Idempotency-Key` of a header-idempotent POST (x-idempotency kind
     * header): pass your own (a job id) to make a retry of the whole job
     * safe; otherwise one is made up per call. Ignored by the routes with a
     * business key.
     */
    idempotencyKey?: string
    /** Milliseconds per attempt (the client's `timeout`). */
    timeout?: number
    /** Retries of this call (the client's `maxRetries`). */
    maxRetries?: number
    /** Cancels the call, its retries included. */
    signal?: AbortSignal
    /** Extra headers (e.g. your own `X-Request-Id`). */
    headers?: Record<string, string>
}

/** What the runtime needs to know about an operation (generated). */
export interface OperationMeta {
    /** The operationId in the API reference. */
    readonly id: string
    /** The HTTP method. */
    readonly method: string
    /** The path under /api/v1, with `{name}` placeholders. */
    readonly path: string
    /** The placeholders of {@link OperationMeta.path}, in order. */
    readonly pathParams: readonly string[]
    /** What follows the path parameters in the method's arguments. */
    readonly input: 'body' | 'query' | 'none'
    /** How the answer is decoded: JSON, a file (`Blob`) or nothing. */
    readonly response: 'json' | 'blob' | 'void'
    /** How a list pages (x-pagination); null for a single resource. */
    readonly pagination: PaginationMeta | null
    /** A raw request (evide.request). */
    readonly raw?: boolean
    /** How a write is made safe to retry (x-idempotency); null for a read. */
    readonly idempotency: {
        /** `body` (a business key), `header` or `body-or-header`. */
        readonly kind: string
        /** The header that carries the key (`Idempotency-Key`). */
        readonly header?: string
        /** The body field that is the business key. */
        readonly bodyKey?: string
    } | null
}

/** A call's input: path parameters, query and body. */
export interface CallInput {
    path?: Record<string, string>
    query?: object
    body?: unknown
}

/** @internal The transport's settings (the client's options, resolved). */
export interface TransportOptions {
    apiKey: string
    baseURL: string
    timeout: number
    maxRetries: number
    maxRetryWait: number
    fetch: typeof fetch
    defaultHeaders: Record<string, string>
}

/** The statuses retried with backoff (STYLE.md, Clients). */
const RETRYABLE = new Set([429, 502, 503, 504])

/**
 * A duplicate of a request still running (409 with Retry-After): safe to
 * retry with the same key, which gets the first request's answer.
 */
const IN_PROGRESS = 'IDEMPOTENCY_REQUEST_IN_PROGRESS'

/**
 * @internal The transport under the generated resources: builds the
 * request, sends it with retries and timeouts, decodes the answer or throws
 * an {@link EvideError}.
 */
export class Transport {
    /** Overridable in tests. */
    sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
        new Promise((resolve, reject) => {
            if (signal?.aborted) return reject(signal.reason)
            const timer = setTimeout(() => {
                signal?.removeEventListener('abort', onAbort)
                resolve()
            }, ms)
            const onAbort = () => {
                clearTimeout(timer)
                reject(signal?.reason)
            }
            signal?.addEventListener('abort', onAbort, { once: true })
        })
    /** Overridable in tests: between half and all of ms. */
    jitter = (ms: number): number => ms / 2 + Math.random() * (ms / 2)
    /** Overridable in tests: added to a Retry-After, up to a tenth (≤ 1 s). */
    retryAfterJitter = (ms: number): number =>
        Math.random() * Math.min(ms / 10, 1000)

    /** The settings, without the API key (kept private, never printed). */
    readonly options: Omit<TransportOptions, 'apiKey'>
    readonly #apiKey: string

    constructor(options: TransportOptions) {
        const { apiKey, ...rest } = options
        this.#apiKey = apiKey
        this.options = rest
    }

    /** Never prints the API key (console.log, util.inspect). */
    [Symbol.for('nodejs.util.inspect.custom')](): string {
        return `Transport(${this.options.baseURL})`
    }

    toJSON(): Record<string, unknown> {
        return { baseURL: this.options.baseURL }
    }

    /** Calls an operation. */
    call<T>(
        op: OperationMeta,
        input: CallInput,
        options?: RequestOptions
    ): APIPromise<T> {
        return new APIPromise(this.send<T>(op, input, options))
    }

    /** Calls a list operation; the answer pages on (x-pagination). */
    list<Item, Body>(
        op: OperationMeta,
        input: CallInput,
        options?: RequestOptions
    ): PagePromise<Item, Body> {
        const meta = op.pagination
        if (!meta) throw new Error(`evide: ${op.id} is not a list`)
        const fetchPage = async (
            query: object | undefined
        ): Promise<APIResponse<Page<Item, Body>>> => {
            const res = await this.send<Body>(op, { ...input, query }, options)
            const page = new Page<Item, Body>(
                res.data,
                meta,
                async (cursor) => {
                    const next = await fetchPage({
                        ...query,
                        [meta.cursorParam]: cursor,
                    })
                    return next.data
                }
            )
            return { ...res, data: page }
        }
        return new PagePromise(fetchPage(input.query))
    }

    /** Sends a request for an operation or a raw path. */
    async send<T>(
        op: OperationMeta,
        input: CallInput,
        options: RequestOptions = {}
    ): Promise<APIResponse<T>> {
        const url = this.url(op, input)
        const headers: Record<string, string> = {
            Accept: 'application/json',
            Authorization: `Bearer ${this.#apiKey}`,
            'X-Office-SDK': `node/${VERSION}`,
            ...userAgent(),
            ...this.options.defaultHeaders,
            ...options.headers,
        }
        let body: string | undefined
        if (input.body !== undefined) {
            body = JSON.stringify(input.body)
            headers['Content-Type'] = 'application/json'
        }
        const key = idempotencyKey(op, input, options)
        if (key) headers['Idempotency-Key'] = key

        const maxRetries = options.maxRetries ?? this.options.maxRetries
        for (let attempt = 0; ; attempt++) {
            // Cancelled before (or between) attempts: send nothing more.
            options.signal?.throwIfAborted()
            const result = await this.attempt<T>(
                op,
                url,
                headers,
                body,
                options
            )
            if (result.ok) return result.value
            const { error, retryAfter } = result
            if (
                !result.retryable ||
                attempt >= maxRetries ||
                options.signal?.aborted
            ) {
                throw error
            }
            // A DELETE is retried only when it cannot have been carried out.
            if (
                op.method === 'DELETE' &&
                !result.connectFailed &&
                !(error instanceof EvideError && error.status === 429)
            ) {
                throw error
            }
            let wait: number
            if (retryAfter !== undefined) {
                // Evide asks for longer than we wait: give up now.
                if (retryAfter * 1000 > this.options.maxRetryWait) throw error
                wait =
                    retryAfter * 1000 + this.retryAfterJitter(retryAfter * 1000)
            } else {
                wait = this.jitter(500 * 2 ** attempt)
            }
            await this.sleep(
                Math.min(wait, this.options.maxRetryWait),
                options.signal
            )
        }
    }

    private async attempt<T>(
        op: OperationMeta,
        url: string,
        headers: Record<string, string>,
        body: string | undefined,
        options: RequestOptions
    ): Promise<
        | { ok: true; value: APIResponse<T> }
        | {
              ok: false
              retryable: boolean
              error: Error
              retryAfter?: number
              connectFailed?: boolean
          }
    > {
        const timeout = options.timeout ?? this.options.timeout
        const controller = new AbortController()
        let timedOut = false
        const timer = setTimeout(() => {
            timedOut = true
            controller.abort()
        }, timeout)
        const onAbort = () => controller.abort(options.signal?.reason)
        options.signal?.addEventListener('abort', onAbort, { once: true })
        try {
            const res = await this.options.fetch(url, {
                method: op.method,
                headers,
                body,
                signal: controller.signal,
            })
            const requestId = res.headers.get('x-request-id') ?? undefined
            if (res.ok) {
                let data: T
                try {
                    data = (await decode(res, op.response)) as T
                } catch (err) {
                    if (!(err instanceof SyntaxError)) throw err
                    // Not a network failure: retrying would not help.
                    return {
                        ok: false,
                        retryable: false,
                        error: new EvideConnectionError(
                            `evide: ${op.method} ${op.path}: the answer is not JSON`,
                            { cause: err }
                        ),
                    }
                }
                return {
                    ok: true,
                    value: {
                        data,
                        status: res.status,
                        headers: res.headers,
                        requestId,
                        created: res.status === 201,
                        replayed:
                            res.headers.get('idempotent-replayed') === 'true',
                    },
                }
            }
            const text = await res.text()
            let problem: unknown
            try {
                problem = JSON.parse(text)
            } catch {
                problem = undefined
            }
            const error = new EvideError(res.status, res.headers, problem)
            return {
                ok: false,
                retryable:
                    RETRYABLE.has(res.status) ||
                    (res.status === 409 && error.code === IN_PROGRESS),
                error,
                retryAfter: parseRetryAfter(res.headers.get('retry-after')),
            }
        } catch (err) {
            if (options.signal?.aborted) {
                return { ok: false, retryable: false, error: asError(err) }
            }
            if (timedOut) {
                return {
                    ok: false,
                    retryable: true,
                    error: new EvideTimeoutError(
                        `evide: ${op.method} ${op.path}: no answer within ${timeout} ms`,
                        { cause: err }
                    ),
                }
            }
            return {
                ok: false,
                retryable: true,
                connectFailed: connectFailed(err),
                error: new EvideConnectionError(
                    `evide: ${op.method} ${op.path}: ${asError(err).message}`,
                    { cause: err }
                ),
            }
        } finally {
            clearTimeout(timer)
            options.signal?.removeEventListener('abort', onAbort)
        }
    }

    private url(op: OperationMeta, input: CallInput): string {
        const path = op.path.replace(/\{(\w+)\}/g, (_, name: string) => {
            const value = input.path?.[name]
            if (value === undefined || value === '') {
                throw new TypeError(`evide: ${op.id}: ${name} is required`)
            }
            return encodeURIComponent(value)
        })
        const query = new URLSearchParams()
        for (const [k, v] of Object.entries(input.query ?? {})) {
            if (v === undefined || v === null) continue
            query.append(k, v instanceof Date ? v.toISOString() : String(v))
        }
        const qs = query.toString()
        return `${this.options.baseURL}${path}${qs ? `?${qs}` : ''}`
    }
}

/** The key a header-idempotent POST sends, made up unless given. */
function idempotencyKey(
    op: OperationMeta,
    input: CallInput,
    options: RequestOptions
): string | undefined {
    const kind = op.idempotency?.kind
    if (kind === 'header') return options.idempotencyKey ?? randomKey()
    if (kind === 'body-or-header') {
        const bodyKey = op.idempotency?.bodyKey
        const body = input.body as Record<string, unknown> | undefined
        if (bodyKey && body?.[bodyKey]) return undefined
        return options.idempotencyKey ?? randomKey()
    }
    // Raw requests (evide.request): a POST or PATCH gets a key (the
    // caller's or made up), so its retries are safe.
    if (op.raw) {
        if (op.method === 'POST' || op.method === 'PATCH') {
            return options.idempotencyKey ?? randomKey()
        }
        return options.idempotencyKey
    }
    return undefined
}

function randomKey(): string {
    return globalThis.crypto.randomUUID()
}

async function decode(res: Response, kind: OperationMeta['response']) {
    if (kind === 'void' || res.status === 204) {
        await res.body?.cancel()
        return undefined
    }
    if (kind === 'blob') return res.blob()
    const text = await res.text()
    return text ? JSON.parse(text) : undefined
}

function userAgent(): Record<string, string> {
    // Browsers refuse to set it; server runtimes send it.
    const proc = (globalThis as { process?: { versions?: { node?: string } } })
        .process
    return proc?.versions?.node
        ? {
              'User-Agent': `evide-sdk-typescript/${VERSION} node/${proc.versions.node}`,
          }
        : {}
}

/** Whether fetch failed before the request reached the server. */
function connectFailed(err: unknown): boolean {
    const code = (err as { cause?: { code?: string } })?.cause?.code
    return (
        code !== undefined &&
        [
            'ECONNREFUSED',
            'ENOTFOUND',
            'EAI_AGAIN',
            'EHOSTUNREACH',
            'ENETUNREACH',
            'UND_ERR_CONNECT_TIMEOUT',
        ].includes(code)
    )
}

function asError(err: unknown): Error {
    return err instanceof Error ? err : new Error(String(err))
}
