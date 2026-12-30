import type { ErrorCode, Problem, Violation } from './generated/types.gen.js'

/**
 * A problem code. The list is open (STYLE.md, "Enums are open"): Evide
 * adds codes, so treat one you do not know by its HTTP status.
 */
export type ProblemCode = ErrorCode | (string & {})

/**
 * Evide's error answer: an RFC 9457 problem (`application/problem+json`).
 * Branch on {@link EvideError.code} (or {@link EvideError.hasCode}), never
 * on {@link EvideError.detail}. Quote {@link EvideError.requestId} to
 * support.
 */
export class EvideError extends Error {
    /** `EvideError`. */
    override readonly name: string = 'EvideError'
    /** The HTTP status. */
    readonly status: number
    /** The stable machine-readable code (absent on a proxy's error page). */
    readonly code: ProblemCode | undefined
    /** The HTTP status phrase. */
    readonly title: string | undefined
    /** English for people and logs; never parse it. */
    readonly detail: string | undefined
    /** The code's entry on the errors page. */
    readonly type: string | undefined
    /** `urn:uuid:<request id>` of the request that did the work. */
    readonly instance: string | undefined
    /**
     * The request id of the request that did the work: on an
     * `Idempotency-Key` replay the first request's, while
     * {@link EvideError.requestId} is the retry's.
     */
    readonly traceId: string | undefined
    /** When Evide answered (RFC 3339). */
    readonly timestamp: string | undefined
    /** Per field (its JSON path) the English message, on a 400. */
    readonly fields: Record<string, string> | undefined
    /** {@link EvideError.fields} as rule and parameter per field. */
    readonly violations: Violation[] | undefined
    /** The answer's `X-Request-Id`. */
    readonly requestId: string | undefined
    /** The answer's headers. */
    readonly headers: Headers
    /** The problem as Evide sent it (empty when the body was not one). */
    readonly problem: Partial<Problem>

    /**
     * Made by the client from an error answer; build one yourself only to
     * fake Evide in a test.
     *
     * @param status - The HTTP status.
     * @param headers - The answer's headers.
     * @param body - The decoded body: a problem, or anything else (a
     *   proxy's page), which leaves the problem's members undefined.
     */
    constructor(status: number, headers: Headers, body: unknown) {
        const problem = isProblem(body) ? body : {}
        const code = problem.code
        const detail = problem.detail
        super(
            `evide: ${status}${code ? ` ${code}` : ''}${detail ? `: ${detail}` : ''}` +
                (headers.get('x-request-id')
                    ? ` (request ${headers.get('x-request-id')})`
                    : '')
        )
        this.status = status
        this.headers = headers
        this.problem = problem
        this.code = code
        this.title = problem.title
        this.detail = detail
        this.type = problem.type
        this.instance = problem.instance
        this.traceId = problem.traceId
        this.timestamp = problem.timestamp
        this.fields = problem.fields
        this.violations = problem.violations
        this.requestId = headers.get('x-request-id') ?? undefined
    }

    /**
     * Whether the problem's code is one of codes.
     *
     * @param codes - The codes to match.
     * @returns True when {@link EvideError.code} is one of them.
     */
    hasCode(...codes: ProblemCode[]): boolean {
        return this.code !== undefined && codes.includes(this.code)
    }

    /** The answer's `Retry-After` in seconds (429, 503, an idempotency 409). */
    get retryAfter(): number | undefined {
        return parseRetryAfter(this.headers.get('retry-after'))
    }
}

/**
 * No answer from Evide: the network failed (retried already). The
 * underlying error is in `cause`. Safe to retry with the same idempotency
 * key: Evide may or may not have done the work.
 */
export class EvideConnectionError extends Error {
    /** `EvideConnectionError`. */
    override readonly name: string = 'EvideConnectionError'

    /**
     * Made by the client when no answer came.
     *
     * @param message - What failed.
     * @param options - The underlying error as `cause`.
     */
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options)
    }
}

/** No answer within the timeout (retried already). */
export class EvideTimeoutError extends EvideConnectionError {
    /** `EvideTimeoutError`. */
    override readonly name: string = 'EvideTimeoutError'

    /**
     * Made by the client when an attempt got no answer within `timeout`.
     *
     * @param message - Which call and how long it waited.
     * @param options - The abort as `cause`.
     */
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options)
    }
}

/**
 * Whether err is Evide's error answer, optionally with one of codes.
 *
 * @example
 * ```ts
 * try {
 *     await evide.eet.sales.getByKey('pos1:receipt:12345')
 * } catch (err) {
 *     if (!isEvideError(err, 'EET_SALE_NOT_FOUND')) throw err
 *     // never arrived: post it again with the same key
 * }
 * ```
 *
 * @param err - Anything caught.
 * @param codes - Codes to match; none matches any error answer.
 * @returns True when err is an {@link EvideError} (with one of codes).
 */
export function isEvideError(
    err: unknown,
    ...codes: ProblemCode[]
): err is EvideError {
    return (
        err instanceof EvideError &&
        (codes.length === 0 || err.hasCode(...codes))
    )
}

function isProblem(body: unknown): body is Partial<Problem> {
    return (
        typeof body === 'object' &&
        body !== null &&
        typeof (body as { status?: unknown }).status === 'number'
    )
}

/**
 * @internal Retry-After as seconds: delta-seconds or an HTTP date.
 *
 * @param value - The header's value.
 * @returns Seconds to wait (≥ 0), or undefined when absent or unreadable.
 */
export function parseRetryAfter(value: string | null): number | undefined {
    if (!value) return undefined
    if (/^\d+$/.test(value.trim())) return Number(value.trim())
    // An HTTP date names its weekday and month; anything else (a negative
    // or fractional number) is not a Retry-After.
    if (!/[a-z]/i.test(value)) return undefined
    const at = Date.parse(value)
    if (Number.isNaN(at)) return undefined
    return Math.max(0, (at - Date.now()) / 1000)
}
