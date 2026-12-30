import {
    type APIPromise,
    type OperationMeta,
    type RequestOptions,
    Transport,
} from './core.js'
import { Resources } from './generated/resources.gen.js'

/** The client's options. */
export interface EvideOptions {
    /**
     * The organization's API key (`ak_…`; a sandbox's `ak_test_…`).
     * Default: the `EVIDE_API_KEY` environment variable.
     */
    apiKey?: string
    /**
     * The API's origin. Default: `https://api.evide.cz`.
     */
    baseURL?: string
    /** Milliseconds per attempt before it is abandoned (and retried). Default 60 000. */
    timeout?: number
    /** Retries of a 429, 502, 503, 504, a network error or a timeout. Default 3. */
    maxRetries?: number
    /** The longest wait between retries, `Retry-After` included, in ms. Default 30 000. */
    maxRetryWait?: number
    /** The fetch to use (tests, proxies). Default: the global fetch. */
    fetch?: typeof fetch
    /** Headers sent with every request. */
    defaultHeaders?: Record<string, string>
    /**
     * Allow running in a browser. An API key in a web page is readable by
     * everyone who opens it: call Evide from your server instead. Only for
     * a tool on your own machine with a sandbox key.
     */
    dangerouslyAllowBrowser?: boolean
    /**
     * Allow a plain-http base URL other than localhost, 127.0.0.1 and ::1
     * (a test proxy); never in production.
     */
    allowInsecureHttp?: boolean
}

/** A raw request ({@link Evide.request}). */
export interface RawRequest extends RequestOptions {
    /** The HTTP method. */
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    /** The path under /api/v1, e.g. `/documents/123`. */
    path: string
    /** The query; `undefined` values are left out. */
    query?: Record<string, string | number | boolean | undefined>
    /** The JSON body (POST, PUT, PATCH). */
    body?: unknown
}

/** The production API's origin, used unless `baseURL` or `EVIDE_BASE_URL` says otherwise. */
export const DEFAULT_BASE_URL = 'https://api.evide.cz'

/**
 * The Evide product API client: one per API key, safe to share across
 * requests. Methods are grouped as the API reference groups them
 * (`evide.documents.issue()`, `evide.eet.sales.record()`, …).
 *
 * @example
 * ```ts
 * import { Evide } from '@evidecz/sdk'
 *
 * const evide = new Evide({ apiKey: process.env.EVIDE_API_KEY })
 * const sale = await evide.eet.sales.record({
 *     idempotencyKey: 'receipt:1',
 *     register: 'POKLADNA1',
 *     soldAt: new Date().toISOString(),
 *     total: 105000, // haléře
 * })
 * for await (const doc of evide.documents.list({ brand: 'bookitive' })) {
 *     console.log(doc.number)
 * }
 * ```
 */
export class Evide extends Resources {
    /** Whether the key is a sandbox organization's (`ak_test_…`). */
    readonly isSandbox: boolean
    /** The API's origin the client calls (without `/api/v1`). */
    readonly baseURL: string
    readonly #transport: Transport

    /**
     * Creates a client. Nothing is sent until the first call.
     *
     * @param options - The API key, base URL, timeouts and retries; every
     *   one has a default (the key from `EVIDE_API_KEY`).
     * @throws `Error` when there is no API key, the base URL is invalid or
     *   plain http (other than localhost) without `allowInsecureHttp`,
     *   there is no `fetch`, or it runs in a browser without
     *   `dangerouslyAllowBrowser`.
     */
    constructor(options: EvideOptions = {}) {
        if (isBrowser() && !options.dangerouslyAllowBrowser) {
            throw new Error(
                'evide: this looks like a browser, where the API key would be ' +
                    'readable by everyone who opens the page. Call Evide from ' +
                    'your server. To run here anyway (a local tool with a sandbox ' +
                    'key), pass dangerouslyAllowBrowser: true.'
            )
        }
        const apiKey = options.apiKey ?? env('EVIDE_API_KEY')
        if (!apiKey) {
            throw new Error(
                'evide: no API key (pass apiKey or set EVIDE_API_KEY)'
            )
        }
        const origin = (
            options.baseURL ??
            env('EVIDE_BASE_URL') ??
            DEFAULT_BASE_URL
        )
            .replace(/\/+$/, '')
            .replace(/\/api\/v1$/, '')
        if (!/^https?:\/\/[^/]+/.test(origin)) {
            throw new Error(`evide: invalid base URL ${JSON.stringify(origin)}`)
        }
        const host = new URL(origin).hostname
        if (
            origin.startsWith('http:') &&
            !options.allowInsecureHttp &&
            !['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)
        ) {
            throw new Error(
                `evide: ${origin} is not https (allowInsecureHttp to allow it)`
            )
        }
        const fetchImpl = options.fetch ?? globalThis.fetch
        if (!fetchImpl) {
            throw new Error('evide: no fetch (Node 20+ or pass options.fetch)')
        }
        const transport = new Transport({
            apiKey,
            baseURL: `${origin}/api/v1`,
            timeout: options.timeout ?? 60_000,
            maxRetries: options.maxRetries ?? 3,
            maxRetryWait: options.maxRetryWait ?? 30_000,
            fetch: (input, init) => fetchImpl(input, init),
            defaultHeaders: options.defaultHeaders ?? {},
        })
        super(transport)
        this.#transport = transport
        this.baseURL = origin
        this.isSandbox = apiKey.startsWith('ak_test_')
    }

    /** @internal Never prints the API key (console.log, util.inspect). */
    [Symbol.for('nodejs.util.inspect.custom')](): string {
        return `Evide(${this.baseURL}${this.isSandbox ? ', sandbox' : ''})`
    }

    /**
     * What `JSON.stringify` writes: the base URL and whether it is a
     * sandbox, never the API key.
     *
     * @returns `{ baseURL, isSandbox }`.
     */
    toJSON(): Record<string, unknown> {
        return { baseURL: this.baseURL, isSandbox: this.isSandbox }
    }

    /**
     * Calls any route of /api/v1, with the same retries, timeouts and
     * errors: for a route this SDK version does not know yet. A POST or
     * PATCH carries an `Idempotency-Key` (`options.idempotencyKey`, or one
     * made up), so its retries are safe; a DELETE is retried only when it
     * cannot have reached Evide (429, a failed connection).
     *
     * @example
     * ```ts
     * const status = await evide.request<{ enabled: boolean }>({
     *     method: 'GET',
     *     path: '/eet/status',
     * })
     * ```
     *
     * @typeParam T - The answer's type (unchecked).
     * @param req - The method, path, query, body and per-call options.
     * @returns The decoded answer; `withResponse()` for the status, headers
     *   and request id.
     * @throws {@link EvideError} on Evide's error answer;
     *   {@link EvideConnectionError} or {@link EvideTimeoutError} when no
     *   answer came.
     */
    request<T = unknown>(req: RawRequest): APIPromise<T> {
        const op: OperationMeta = {
            id: `${req.method} ${req.path}`,
            method: req.method,
            path: req.path.startsWith('/') ? req.path : `/${req.path}`,
            pathParams: [],
            input: 'none',
            response: 'json',
            pagination: null,
            idempotency: null,
            raw: true,
        }
        return this.#transport.call<T>(
            op,
            { query: req.query, body: req.body },
            req
        )
    }
}

function isBrowser(): boolean {
    const g = globalThis as {
        window?: { document?: unknown }
        process?: { versions?: { node?: string } }
    }
    return (
        typeof g.window?.document !== 'undefined' && !g.process?.versions?.node
    )
}

function env(name: string): string | undefined {
    const proc = (
        globalThis as { process?: { env?: Record<string, string | undefined> } }
    ).process
    return proc?.env?.[name] || undefined
}
