import { describe, expect, it } from 'vitest'

import {
    EvideConnectionError,
    EvideTimeoutError,
    isEvideError,
} from '../src/errors.js'
import { caught, fake, json, problem } from './helpers.js'

describe('retries', () => {
    it('retries 429 after Retry-After and 503 with backoff', async () => {
        const { api, seen, waits } = fake((_, n) =>
            n === 1
                ? problem(429, 'TOO_MANY_REQUESTS', { 'Retry-After': '7' })
                : n === 2
                  ? problem(503, 'SERVICE_UNAVAILABLE')
                  : json({ id: '9' }, 201)
        )
        const res = await api.eet.sales
            .record({
                idempotencyKey: 'k',
                register: 'P1',
                soldAt: '2026-12-24T10:00:00+01:00',
                total: 100,
            })
            .withResponse()
        expect(res.data.id).toBe('9')
        expect(res.created).toBe(true)
        expect(seen).toHaveLength(3)
        expect(waits).toEqual([7000, 1000])
    })

    it('gives up when Retry-After is above maxRetryWait', async () => {
        const { api, transport, seen, waits } = fake(() =>
            problem(502, 'BAD_GATEWAY', { 'Retry-After': '120' })
        )
        transport.options.maxRetryWait = 5000
        const err = await caught(api.organization.get())
        expect(err.status).toBe(502)
        expect(seen).toHaveLength(1)
        expect(waits).toEqual([])
        const again = fake(() => problem(503, 'SERVICE_UNAVAILABLE'))
        await caught(again.api.organization.get())
        expect(again.seen).toHaveLength(4)
        expect(again.waits).toEqual([500, 1000, 2000])
    })

    it('retries a DELETE only when it cannot have been carried out', async () => {
        const after503 = fake(() => problem(503, 'SERVICE_UNAVAILABLE'))
        await caught(after503.api.webhooks.endpoints.delete('9'))
        expect(after503.seen).toHaveLength(1)
        const after429 = fake((_, n) =>
            n === 1
                ? problem(429, 'TOO_MANY_REQUESTS', { 'Retry-After': '1' })
                : new Response(null, { status: 204 })
        )
        await after429.api.webhooks.endpoints.delete('9')
        expect(after429.seen).toHaveLength(2)
        const refused = fake((_, n) => {
            if (n === 1) {
                throw Object.assign(new TypeError('fetch failed'), {
                    cause: { code: 'ECONNREFUSED' },
                })
            }
            return new Response(null, { status: 204 })
        })
        await refused.api.webhooks.endpoints.delete('9')
        expect(refused.seen).toHaveLength(2)
        const reset = fake(() => {
            throw Object.assign(new TypeError('fetch failed'), {
                cause: { code: 'ECONNRESET' },
            })
        })
        await caught(reset.api.webhooks.endpoints.delete('9'))
        expect(reset.seen).toHaveLength(1)
    })

    it('does not retry a 409 or a 422', async () => {
        const { api, seen } = fake(() => problem(409, 'IDEMPOTENCY_KEY_REUSED'))
        await expect(
            api.eet.sales.record({
                idempotencyKey: 'k',
                register: 'P1',
                soldAt: 'x',
            })
        ).rejects.toThrow(/IDEMPOTENCY_KEY_REUSED/)
        expect(seen).toHaveLength(1)
    })

    it('retries network errors and timeouts, then throws', async () => {
        const { api, seen } = fake(() => {
            throw new TypeError('fetch failed')
        }, 2)
        const err = await caught(api.organization.get())
        expect(err).toBeInstanceOf(EvideConnectionError)
        expect(err.message).toMatch(/fetch failed/)
        expect(seen).toHaveLength(3)

        const slow = fake(
            (req) =>
                new Promise<Response>((_, reject) => {
                    req.signal?.addEventListener('abort', () =>
                        reject(new DOMException('aborted', 'AbortError'))
                    )
                }),
            1
        )
        slow.transport.options.timeout = 5
        const timeout = await caught(slow.api.organization.get())
        expect(timeout).toBeInstanceOf(EvideTimeoutError)
        expect(slow.seen).toHaveLength(2)
    })

    it('stops at the caller’s abort', async () => {
        const controller = new AbortController()
        const { api, seen } = fake(() => {
            controller.abort(new Error('mine'))
            throw new Error('aborted')
        })
        await expect(
            api.organization.get({ signal: controller.signal })
        ).rejects.toThrow('aborted')
        expect(seen).toHaveLength(1)
    })
})

describe('errors', () => {
    it('decodes the problem with the request id', async () => {
        const { api } = fake(() =>
            problem(422, 'EET_REGISTER_UNKNOWN', { 'X-Request-Id': 'req-1' })
        )
        const err = await caught(
            api.eet.sales.record({
                idempotencyKey: 'k',
                register: 'NOPE',
                soldAt: 'x',
            })
        )
        expect(isEvideError(err)).toBe(true)
        expect(isEvideError(err, 'EET_REGISTER_UNKNOWN')).toBe(true)
        expect(isEvideError(err, 'EET_SALE_NOT_FOUND')).toBe(false)
        expect(err.status).toBe(422)
        expect(err.code).toBe('EET_REGISTER_UNKNOWN')
        expect(err.hasCode('X', 'EET_REGISTER_UNKNOWN')).toBe(true)
        expect(err.requestId).toBe('req-1')
        expect(err.traceId).toBe('trace-1')
        expect(err.detail).toBe('detail of EET_REGISTER_UNKNOWN')
        expect(err.fields).toEqual({ 'lines[0].quantity': 'is required' })
        expect(err.message).toBe(
            'evide: 422 EET_REGISTER_UNKNOWN: detail of EET_REGISTER_UNKNOWN (request req-1)'
        )
    })

    it('keeps the status of a page that is not a problem', async () => {
        const { api } = fake(
            () =>
                new Response('<html>bad gateway</html>', {
                    status: 403,
                    headers: { 'X-Request-Id': 'req-2', 'Retry-After': '3' },
                })
        )
        const err = await caught(api.organization.get())
        expect(err.status).toBe(403)
        expect(err.code).toBeUndefined()
        expect(err.requestId).toBe('req-2')
        expect(err.retryAfter).toBe(3)
    })
})

describe('requests', () => {
    it('sends the key, the SDK and the body; encodes path parameters', async () => {
        const { api, seen } = fake(() => json({ id: '1' }))
        await api.eet.sales.getByKey('s13:receipt/1 ž')
        await api.eet.sales.list({ register: 'P1', limit: 2, since: undefined })
        const [get, list] = seen
        expect(get!.url.pathname).toBe(
            '/api/v1/eet/sales/by-key/s13%3Areceipt%2F1%20%C5%BE'
        )
        expect(get!.headers.get('authorization')).toBe('Bearer ak_test_1')
        expect(get!.headers.get('x-office-sdk')).toMatch(/^node\/\d+\.\d+\.\d+/)
        expect(get!.headers.get('user-agent')).toMatch(
            /^evide-sdk-typescript\//
        )
        expect(list!.url.search).toBe('?register=P1&limit=2')
    })

    it('decodes binary and empty answers', async () => {
        const { api } = fake((req) =>
            req.url.pathname.endsWith('/pdf')
                ? new Response('%PDF-1.7', {
                      headers: { 'Content-Type': 'application/pdf' },
                  })
                : new Response(null, { status: 204 })
        )
        const pdf = await api.documents.pdf('9')
        expect(await pdf.text()).toBe('%PDF-1.7')
        expect(await api.webhooks.endpoints.delete('9')).toBeUndefined()
    })

    it('tells a replay from a first answer', async () => {
        const { api } = fake(() =>
            json({ id: '9' }, 200, {
                'Idempotent-Replayed': 'true',
                'X-Request-Id': 'r',
            })
        )
        const res = await api.vatIds
            .validate({ vatId: 'CZ01234561' })
            .withResponse()
        expect(res).toMatchObject({
            created: false,
            replayed: true,
            requestId: 'r',
            status: 200,
        })
    })
})

describe('idempotency keys', () => {
    it('makes one up for header-idempotent POSTs, the same on every retry', async () => {
        const { api, seen } = fake((_, n) =>
            n === 1 ? problem(503, 'SERVICE_UNAVAILABLE') : json({})
        )
        await api.vatIds.validate({ vatId: 'CZ01234561' })
        const [a, b] = seen.map((s) => s.headers.get('idempotency-key'))
        expect(a).toMatch(/^[0-9a-f-]{36}$/)
        expect(b).toBe(a)
    })

    it('takes the caller’s key; none on business-key routes', async () => {
        const { api, seen } = fake(() => json({}))
        await api.documents.cancel('9', {}, { idempotencyKey: 'job-7' })
        await api.eet.sales.record(
            { idempotencyKey: 's:1', register: 'P', soldAt: 'x' },
            { idempotencyKey: 'ignored' }
        )
        await api.documents.creditNotes.create('9', { reason: 'r' })
        await api.documents.creditNotes.create('9', {
            reason: 'r',
            idempotencyKey: 'refund:1',
        })
        const keys = seen.map((s) => s.headers.get('idempotency-key'))
        expect(keys[0]).toBe('job-7')
        expect(keys[1]).toBeNull()
        expect(keys[2]).toMatch(/^[0-9a-f-]{36}$/)
        expect(keys[3]).toBeNull()
    })
})

describe('answers', () => {
    it('does not retry a success that is not JSON', async () => {
        const { api, seen } = fake(
            () => new Response('<html>', { status: 200 })
        )
        const err = await caught(api.organization.get())
        expect(err).toBeInstanceOf(EvideConnectionError)
        expect(err.message).toMatch(/not JSON/)
        expect(seen).toHaveLength(1)
    })
})

describe('in-progress duplicates', () => {
    it('retries 409 IDEMPOTENCY_REQUEST_IN_PROGRESS after Retry-After, with the same key', async () => {
        const { api, seen, waits } = fake((_, n) =>
            n === 1
                ? problem(409, 'IDEMPOTENCY_REQUEST_IN_PROGRESS', {
                      'Retry-After': '2',
                  })
                : json({ id: '1' })
        )
        await api.vatIds.validate({ vatId: 'CZ01234561' })
        expect(waits).toEqual([2000])
        expect(seen[1]!.headers.get('idempotency-key')).toBe(
            seen[0]!.headers.get('idempotency-key')
        )
    })
})
