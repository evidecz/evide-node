import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    EvideConnectionError,
    EvideError,
    EvideTimeoutError,
    isEvideError,
    parseRetryAfter,
} from '../src/errors.js'

const problemBody = {
    status: 422,
    code: 'EET_REGISTER_UNKNOWN',
    title: 'Unprocessable Entity',
    detail: 'no register P9',
    type: 'https://api.evide.cz/api/v1/docs/errors#EET_REGISTER_UNKNOWN',
    instance: 'urn:uuid:1',
    traceId: 'trace-1',
    timestamp: '2027-01-15T09:30:00Z',
    fields: { register: 'unknown' },
    violations: [{ field: 'register', rule: 'known', detail: 'unknown' }],
}

describe('EvideError', () => {
    it('carries every member of the problem', () => {
        const err = new EvideError(
            422,
            new Headers({ 'X-Request-Id': 'req-9' }),
            problemBody
        )
        expect(err).toBeInstanceOf(Error)
        expect(err.name).toBe('EvideError')
        expect(err).toMatchObject({
            status: 422,
            code: 'EET_REGISTER_UNKNOWN',
            title: 'Unprocessable Entity',
            detail: 'no register P9',
            type: problemBody.type,
            instance: 'urn:uuid:1',
            traceId: 'trace-1',
            timestamp: '2027-01-15T09:30:00Z',
            fields: { register: 'unknown' },
            requestId: 'req-9',
        })
        expect(err.violations).toHaveLength(1)
        expect(err.problem).toEqual(problemBody)
        expect(err.message).toBe(
            'evide: 422 EET_REGISTER_UNKNOWN: no register P9 (request req-9)'
        )
    })

    it('keeps the status of an answer that is not a problem', () => {
        for (const body of [undefined, 'Bad Gateway', { error: 'x' }, null]) {
            const err = new EvideError(502, new Headers(), body)
            expect(err.status).toBe(502)
            expect(err.code).toBeUndefined()
            expect(err.detail).toBeUndefined()
            expect(err.problem).toEqual({})
            expect(err.message).toBe('evide: 502')
            expect(err.hasCode('BAD_GATEWAY')).toBe(false)
        }
    })

    it('keeps a code the SDK does not know', () => {
        const err = new EvideError(409, new Headers(), {
            status: 409,
            code: 'A_CODE_FROM_THE_FUTURE',
        })
        expect(err.code).toBe('A_CODE_FROM_THE_FUTURE')
        expect(err.hasCode('A_CODE_FROM_THE_FUTURE')).toBe(true)
        expect(err.hasCode('IDEMPOTENCY_KEY_REUSED')).toBe(false)
        expect(err.message).toBe('evide: 409 A_CODE_FROM_THE_FUTURE')
    })

    it('reads Retry-After', () => {
        const err = new EvideError(429, new Headers({ 'Retry-After': '12' }), {
            status: 429,
            code: 'TOO_MANY_REQUESTS',
        })
        expect(err.retryAfter).toBe(12)
        expect(new EvideError(429, new Headers(), {}).retryAfter).toBe(
            undefined
        )
    })
})

describe('isEvideError', () => {
    const err = new EvideError(404, new Headers(), {
        status: 404,
        code: 'EET_SALE_NOT_FOUND',
    })

    it('tells Evide’s answers from other errors', () => {
        expect(isEvideError(err)).toBe(true)
        expect(isEvideError(new Error('x'))).toBe(false)
        expect(isEvideError(new EvideConnectionError('x'))).toBe(false)
        expect(isEvideError(undefined)).toBe(false)
        expect(isEvideError({ status: 404, code: 'EET_SALE_NOT_FOUND' })).toBe(
            false
        )
    })

    it('matches any of the codes', () => {
        expect(isEvideError(err, 'EET_SALE_NOT_FOUND')).toBe(true)
        expect(isEvideError(err, 'X', 'EET_SALE_NOT_FOUND')).toBe(true)
        expect(isEvideError(err, 'X')).toBe(false)
    })
})

describe('connection errors', () => {
    it('keep the cause; a timeout is a connection error', () => {
        const cause = new Error('socket hang up')
        const timeout = new EvideTimeoutError('evide: slow', { cause })
        expect(timeout).toBeInstanceOf(EvideConnectionError)
        expect(timeout).toBeInstanceOf(Error)
        expect(timeout.name).toBe('EvideTimeoutError')
        expect(timeout.cause).toBe(cause)
        expect(new EvideConnectionError('x').name).toBe('EvideConnectionError')
    })
})

describe('parseRetryAfter', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    it('reads delta-seconds', () => {
        expect(parseRetryAfter('7')).toBe(7)
        expect(parseRetryAfter(' 0 ')).toBe(0)
    })

    it('reads an HTTP date, never negative', () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2027-01-15T09:30:00Z'))
        expect(parseRetryAfter('Fri, 15 Jan 2027 09:30:05 GMT')).toBe(5)
        expect(parseRetryAfter('Fri, 15 Jan 2027 09:29:00 GMT')).toBe(0)
    })

    it('ignores what it cannot read', () => {
        expect(parseRetryAfter(null)).toBeUndefined()
        expect(parseRetryAfter('')).toBeUndefined()
        expect(parseRetryAfter('soon')).toBeUndefined()
        expect(parseRetryAfter('-1')).toBeUndefined()
    })
})
