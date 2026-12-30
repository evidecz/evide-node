import { afterEach, describe, expect, it, vi } from 'vitest'

import { type OperationMeta, Transport } from '../src/core.js'
import {
    EvideConnectionError,
    EvideError,
    EvideTimeoutError,
} from '../src/errors.js'
import { caught, fake, json, problem } from './helpers.js'

const sale = {
    idempotencyKey: 's:1',
    register: 'P1',
    soldAt: '2027-01-01T10:00:00+01:00',
    total: 100,
}

describe('which answers are retried', () => {
    it.each([429, 502, 503, 504])('retries %i', async (status) => {
        const { api, seen } = fake((_, n) =>
            n === 1 ? problem(status, 'X') : json({ id: '1' })
        )
        await api.organization.get()
        expect(seen).toHaveLength(2)
    })

    it.each([400, 401, 403, 404, 409, 410, 422, 500, 501])(
        'does not retry %i',
        async (status) => {
            const { api, seen } = fake(() => problem(status, 'X'))
            const err = await caught(api.organization.get())
            expect(err).toBeInstanceOf(EvideError)
            expect(err.status).toBe(status)
            expect(seen).toHaveLength(1)
        }
    )
})

describe('retry budget and waits', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    it('maxRetries 0 sends once; a call may override the client', async () => {
        const none = fake(() => problem(503, 'X'), 0)
        await caught(none.api.organization.get())
        expect(none.seen).toHaveLength(1)
        expect(none.waits).toEqual([])

        const perCall = fake(() => problem(503, 'X'), 3)
        await caught(perCall.api.organization.get({ maxRetries: 1 }))
        expect(perCall.seen).toHaveLength(2)
    })

    it('backs off exponentially, capped by maxRetryWait', async () => {
        const { api, transport, waits } = fake(() => problem(503, 'X'), 4)
        transport.options.maxRetryWait = 1500
        await caught(api.organization.get())
        expect(waits).toEqual([500, 1000, 1500, 1500])
    })

    it('waits for a Retry-After given as an HTTP date', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2027-01-15T09:30:00Z'))
        const { api, waits } = fake((_, n) =>
            n === 1
                ? problem(503, 'X', {
                      'Retry-After': 'Fri, 15 Jan 2027 09:30:04 GMT',
                  })
                : json({})
        )
        await api.organization.get()
        expect(waits).toEqual([4000])
    })

    it('jitters within its bounds', () => {
        const t = new Transport({
            apiKey: 'ak_test_1',
            baseURL: 'https://evide.test/api/v1',
            timeout: 1000,
            maxRetries: 0,
            maxRetryWait: 30_000,
            fetch: globalThis.fetch,
            defaultHeaders: {},
        })
        for (let i = 0; i < 200; i++) {
            const backoff = t.jitter(1000)
            expect(backoff).toBeGreaterThanOrEqual(500)
            expect(backoff).toBeLessThanOrEqual(1000)
            expect(t.retryAfterJitter(2000)).toBeLessThanOrEqual(200)
            expect(t.retryAfterJitter(60_000)).toBeLessThanOrEqual(1000)
        }
    })
})

describe('sleeping between retries', () => {
    const transport = () =>
        new Transport({
            apiKey: 'ak_test_1',
            baseURL: 'https://evide.test/api/v1',
            timeout: 1000,
            maxRetries: 0,
            maxRetryWait: 30_000,
            fetch: globalThis.fetch,
            defaultHeaders: {},
        })

    it('resolves after the wait', async () => {
        await expect(transport().sleep(1)).resolves.toBeUndefined()
    })

    it('stops when the caller aborts, before or during the wait', async () => {
        const before = new AbortController()
        before.abort(new Error('cancelled'))
        await expect(transport().sleep(10_000, before.signal)).rejects.toThrow(
            'cancelled'
        )
        const during = new AbortController()
        const waiting = transport().sleep(10_000, during.signal)
        during.abort(new Error('later'))
        await expect(waiting).rejects.toThrow('later')
    })
})

describe('cancellation and timeouts', () => {
    it('sends nothing when the signal is already aborted', async () => {
        const { api, seen } = fake(() => json({}))
        const controller = new AbortController()
        controller.abort(new Error('not now'))
        await expect(
            api.organization.get({ signal: controller.signal })
        ).rejects.toThrow('not now')
        expect(seen).toHaveLength(0)
    })

    it('stops retrying once the caller aborts during a wait', async () => {
        const controller = new AbortController()
        const { api, transport, seen } = fake(() => problem(503, 'X'))
        transport.sleep = async () => {
            controller.abort(new Error('gave up'))
            throw controller.signal.reason
        }
        await expect(
            api.organization.get({ signal: controller.signal })
        ).rejects.toThrow('gave up')
        expect(seen).toHaveLength(1)
    })

    it('times out each attempt; a call may set its own timeout', async () => {
        const { api, seen } = fake(
            (req) =>
                new Promise<Response>((_, reject) => {
                    req.signal?.addEventListener('abort', () =>
                        reject(new DOMException('aborted', 'AbortError'))
                    )
                }),
            0
        )
        const err = await caught(api.organization.get({ timeout: 5 }))
        expect(err).toBeInstanceOf(EvideTimeoutError)
        expect(err.message).toBe('evide: GET /org: no answer within 5 ms')
        expect(seen).toHaveLength(1)
    })

    it('passes its own signal to fetch, aborted on the caller’s abort', async () => {
        const controller = new AbortController()
        let inner: AbortSignal | undefined
        const { api } = fake(
            (req) =>
                new Promise<Response>((_, reject) => {
                    inner = req.signal
                    req.signal?.addEventListener('abort', () =>
                        reject(new DOMException('aborted', 'AbortError'))
                    )
                    controller.abort(new Error('stop'))
                }),
            3
        )
        await expect(
            api.organization.get({ signal: controller.signal })
        ).rejects.toThrow()
        expect(inner?.aborted).toBe(true)
    })
})

describe('network errors', () => {
    it.each([
        'ECONNREFUSED',
        'ENOTFOUND',
        'EAI_AGAIN',
        'EHOSTUNREACH',
        'ENETUNREACH',
        'UND_ERR_CONNECT_TIMEOUT',
    ])('retries a DELETE after %s (never reached Evide)', async (code) => {
        const { api, seen } = fake((_, n) => {
            if (n === 1) {
                throw Object.assign(new TypeError('fetch failed'), {
                    cause: { code },
                })
            }
            return new Response(null, { status: 204 })
        })
        await api.webhooks.endpoints.delete('9')
        expect(seen).toHaveLength(2)
    })

    it('wraps a non-Error throw', async () => {
        const { api } = fake(() => {
            throw 'boom'
        }, 0)
        const err = await caught(api.organization.get())
        expect(err).toBeInstanceOf(EvideConnectionError)
        expect(err.message).toBe('evide: GET /org: boom')
    })
})

describe('requests', () => {
    it('merges headers: defaults, then per call; per call wins', async () => {
        const { api, transport, seen } = fake(() => json({}))
        transport.options.defaultHeaders = { 'X-Tenant': 'a', 'X-Both': 'd' }
        await api.organization.get({ headers: { 'X-Both': 'c' } })
        const h = seen[0]!.headers
        expect(h.get('x-tenant')).toBe('a')
        expect(h.get('x-both')).toBe('c')
        expect(h.get('authorization')).toBe('Bearer ak_test_1')
        expect(h.get('accept')).toBe('application/json')
        expect(h.get('user-agent')).toMatch(
            /^evide-sdk-typescript\/\d+\.\d+\.\d+ node\//
        )
        expect(h.get('content-type')).toBeNull()
    })

    it('builds the query: skips empty values, dates as ISO', async () => {
        const { api, seen } = fake(() => json({ sales: [] }))
        await api.eet.sales.list({
            register: 'P1',
            since: new Date('2027-01-01T00:00:00Z') as unknown as string,
            status: undefined,
            cursor: null as unknown as string,
        })
        expect(seen[0]!.url.search).toBe(
            '?register=P1&since=2027-01-01T00%3A00%3A00.000Z'
        )
    })

    it('refuses a missing path parameter', async () => {
        const { api, seen } = fake(() => json({}))
        await expect(api.documents.get('')).rejects.toThrow(
            'evide: getDocument: id is required'
        )
        expect(seen).toHaveLength(0)
    })

    it('decodes an empty 200 as undefined', async () => {
        const { api } = fake(() => new Response('', { status: 200 }))
        expect(await api.organization.get()).toBeUndefined()
    })

    it('refuses to page an operation that is not a list', () => {
        const t = fake(() => json({})).transport
        const op: OperationMeta = {
            id: 'getOrganization',
            method: 'GET',
            path: '/org',
            pathParams: [],
            input: 'none',
            response: 'json',
            pagination: null,
            idempotency: null,
        }
        expect(() => t.list(op, {})).toThrow(
            'evide: getOrganization is not a list'
        )
    })

    it('never prints the API key from the transport', () => {
        const { transport } = fake(() => json({}))
        expect(JSON.stringify(transport)).not.toContain('ak_')
        expect(
            (transport as unknown as Record<symbol, () => string>)[
                Symbol.for('nodejs.util.inspect.custom')
            ]!()
        ).toBe('Transport(https://evide.test/api/v1)')
    })

    it('keeps the business key of an EET sale and sends no header', async () => {
        const { api, seen } = fake((_, n) =>
            n === 1 ? problem(503, 'X') : json({ id: '1' }, 201)
        )
        await api.eet.sales.record(sale)
        for (const s of seen) {
            expect(s.headers.get('idempotency-key')).toBeNull()
            expect(JSON.parse(s.body!)).toEqual(sale)
        }
    })
})

describe('APIPromise', () => {
    it('supports catch, finally and withResponse', async () => {
        const ok = fake(() => json({ id: '1' }, 201))
        const done: string[] = []
        const p = ok.api.organization.get()
        expect(Object.prototype.toString.call(p)).toBe('[object APIPromise]')
        await p.finally(() => done.push('finally'))
        expect(done).toEqual(['finally'])
        expect((await p.withResponse()).status).toBe(201)

        const bad = fake(() => problem(404, 'NOT_FOUND'))
        const code = await bad.api.organization
            .get()
            .catch((err: unknown) => (err as EvideError).code)
        expect(code).toBe('NOT_FOUND')
    })
})
