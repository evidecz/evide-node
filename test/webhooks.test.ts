import { Webhook as StandardWebhook } from 'standardwebhooks'
import { describe, expect, it } from 'vitest'

import { Webhook, WebhookVerificationError } from '../src/webhooks.js'

const secretA = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'
const secretB = 'whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD'
const body = JSON.stringify({
    id: 'evt_1',
    type: 'document.paid',
    version: 1,
    occurredAt: '2026-12-24T10:00:00Z',
    orgId: '1',
    brand: 'b',
    data: { document: { id: '9' } },
})
const ts = 1_798_000_000
const now = () => new Date(ts * 1000)

describe('webhooks', () => {
    it('verifies what the reference implementation signs', async () => {
        const reference = new StandardWebhook(secretA)
        const signature = reference.sign('msg_1', new Date(ts * 1000), body)
        const wh = new Webhook(secretA, { now })
        expect(await wh.sign('msg_1', ts, body)).toBe(signature)
        const event = await wh.verify(body, {
            'webhook-id': 'msg_1',
            'webhook-timestamp': String(ts),
            'webhook-signature': signature,
        })
        expect(event.type).toBe('document.paid')
        if (event.type === 'document.paid') {
            expect(event.data.document?.id).toBe('9')
        }
    })

    it('accepts either secret during a rotation', async () => {
        const both = await new Webhook([secretB, secretA]).sign('m', ts, body)
        expect(both.split(' ')).toHaveLength(2)
        const headers = new Headers({
            'webhook-id': 'm',
            'webhook-timestamp': String(ts),
            'webhook-signature': both,
        })
        for (const secrets of [[secretA], [secretB], [secretB, secretA]]) {
            await expect(
                new Webhook(secrets, { now }).verify(body, headers)
            ).resolves.toMatchObject({ id: 'evt_1' })
        }
        const other = 'whsec_' + btoa('another secret of 24 b')
        await expect(
            new Webhook(other, { now }).verify(body, headers)
        ).rejects.toMatchObject({ reason: 'bad_signature' })
    })

    it('refuses a changed body, a stale timestamp, missing headers', async () => {
        const wh = new Webhook(secretA, { now })
        const sig = await wh.sign('m', ts, body)
        const h = (over: Record<string, string>) => ({
            'webhook-id': 'm',
            'webhook-timestamp': String(ts),
            'webhook-signature': sig,
            ...over,
        })
        await expect(wh.verify(body + ' ', h({}))).rejects.toMatchObject({
            reason: 'bad_signature',
        })
        const stale = new Webhook(secretA, {
            now: () => new Date((ts + 301) * 1000),
        })
        await expect(stale.verify(body, h({}))).rejects.toMatchObject({
            reason: 'bad_timestamp',
        })
        await expect(
            wh.verify(body, h({ 'webhook-signature': '' }))
        ).rejects.toBeInstanceOf(WebhookVerificationError)
        await expect(
            wh.verify(body, h({ 'webhook-signature': 'v2,' + sig.slice(3) }))
        ).rejects.toMatchObject({ reason: 'bad_signature' })
        expect(() => new Webhook('whsec_not base64!')).toThrow(
            WebhookVerificationError
        )
    })

    it('takes bytes as well as a string', async () => {
        const wh = new Webhook(secretA, { now })
        const sig = await wh.sign('m', ts, body)
        const event = await wh.verify(new TextEncoder().encode(body), {
            'Webhook-Id': 'm',
            'Webhook-Timestamp': String(ts),
            'Webhook-Signature': sig,
        })
        expect(event.id).toBe('evt_1')
    })
})

describe('webhook edges', () => {
    const headers = (sig: string, over: Record<string, string> = {}) => ({
        'webhook-id': 'm',
        'webhook-timestamp': String(ts),
        'webhook-signature': sig,
        ...over,
    })

    it('refuses a timestamp too far in the future or not a number', async () => {
        const wh = new Webhook(secretA, { now })
        const early = new Webhook(secretA, {
            now: () => new Date((ts - 301) * 1000),
        })
        const sig = await wh.sign('m', ts, body)
        await expect(early.verify(body, headers(sig))).rejects.toMatchObject({
            reason: 'bad_timestamp',
        })
        await expect(
            wh.verify(body, headers(sig, { 'webhook-timestamp': '1e9' }))
        ).rejects.toMatchObject({ reason: 'bad_timestamp' })
        const wide = new Webhook(secretA, {
            now: () => new Date((ts + 500) * 1000),
            toleranceSeconds: 600,
        })
        await expect(wide.verify(body, headers(sig))).resolves.toMatchObject({
            id: 'evt_1',
        })
    })

    it('names each missing header case', async () => {
        const wh = new Webhook(secretA, { now })
        const sig = await wh.sign('m', ts, body)
        for (const drop of ['webhook-id', 'webhook-timestamp']) {
            const h: Record<string, string> = headers(sig)
            delete h[drop]
            await expect(wh.verify(body, h)).rejects.toMatchObject({
                reason: 'missing_headers',
            })
        }
    })

    it('finds the signature among several, other versions ignored', async () => {
        const wh = new Webhook(secretA, { now })
        const sig = await wh.sign('m', ts, body)
        const many = `v1a,xyz v2,abc v1,${'A'.repeat(44)} ${sig} v1,`
        await expect(wh.verify(body, headers(many))).resolves.toMatchObject({
            id: 'evt_1',
        })
    })

    it('reads Node’s header arrays and an ArrayBuffer body', async () => {
        const wh = new Webhook(secretA, { now })
        const sig = await wh.sign('m', new Date(ts * 1000), body)
        const buf = new TextEncoder().encode(body).buffer as ArrayBuffer
        await expect(
            wh.verify(buf, {
                'webhook-id': 'm',
                'webhook-timestamp': [String(ts)],
                'webhook-signature': [sig],
                'x-other': undefined,
            })
        ).resolves.toMatchObject({ id: 'evt_1' })
    })

    it('refuses a correctly signed body that is not JSON', async () => {
        const wh = new Webhook(secretA, { now })
        const sig = await wh.sign('m', ts, 'not json')
        await expect(wh.verify('not json', headers(sig))).rejects.toMatchObject(
            { reason: 'bad_payload' }
        )
    })

    it('refuses no secret or an empty one', () => {
        expect(() => new Webhook([])).toThrow(WebhookVerificationError)
        expect(() => new Webhook('whsec_')).toThrow(/invalid signing secret/)
        expect(() => new Webhook('whsec_abc')).toThrow(/invalid signing secret/)
    })
})
