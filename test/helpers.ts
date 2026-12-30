import { Transport } from '../src/core.js'
import type { EvideError } from '../src/errors.js'
import { Resources } from '../src/generated/resources.gen.js'

export interface Seen {
    url: URL
    method: string
    headers: Headers
    body: string | undefined
    signal: AbortSignal | undefined
}

export type Handler = (req: Seen, n: number) => Response | Promise<Response>

export function json(
    body: unknown,
    status = 200,
    headers: Record<string, string> = {}
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
    })
}

export function problem(
    status: number,
    code: string,
    headers: Record<string, string> = {}
): Response {
    return new Response(
        JSON.stringify({
            status,
            code,
            title: 'x',
            detail: `detail of ${code}`,
            traceId: 'trace-1',
            fields: { 'lines[0].quantity': 'is required' },
        }),
        {
            status,
            headers: { 'Content-Type': 'application/problem+json', ...headers },
        }
    )
}

/** A Resources client over a fake fetch; records requests and waits. */
export function fake(handler: Handler, maxRetries = 3) {
    const seen: Seen[] = []
    const waits: number[] = []
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
        const req: Seen = {
            url: new URL(String(input)),
            method: init?.method ?? 'GET',
            headers: new Headers(init?.headers),
            body: init?.body as string | undefined,
            signal: init?.signal ?? undefined,
        }
        seen.push(req)
        if (init?.signal?.aborted) throw init.signal.reason
        return handler(req, seen.length)
    }) as typeof fetch
    const transport = new Transport({
        apiKey: 'ak_test_1',
        baseURL: 'https://evide.test/api/v1',
        timeout: 1000,
        maxRetries,
        maxRetryWait: 30_000,
        fetch: fetchImpl,
        defaultHeaders: {},
    })
    transport.sleep = async (ms) => {
        waits.push(ms)
    }
    transport.jitter = (ms) => ms
    transport.retryAfterJitter = () => 0
    return { api: new Resources(transport), transport, seen, waits }
}

/** The error a call ends with (fails the test when it succeeds). */
export async function caught(p: PromiseLike<unknown>): Promise<EvideError> {
    try {
        await p
    } catch (err) {
        return err as EvideError
    }
    throw new Error('the call succeeded')
}
