import type { EventType, Webhooks } from './generated/types.gen.js'

/**
 * An event Evide sends (webhooks) and lists (`GET /events`): the
 * envelope with `data` typed by `type`. Narrow it with a `switch` on
 * `event.type`. Event types grow: ignore one you do not know.
 */
export type EvideEvent = Webhooks['body']

/**
 * The event of one type, e.g. `EventOf<'document.paid'>`.
 *
 * @typeParam T - The event type.
 */
export type EventOf<T extends EventType> = Extract<
    EvideEvent,
    {
        /** The event type. */
        type: T
    }
>

/** Headers as fetch (`Headers`) or Node (`IncomingHttpHeaders`) has them. */
export type HeadersLike =
    Headers | Record<string, string | string[] | undefined>

/**
 * Why a delivery was refused: a header missing, the timestamp malformed or
 * outside the tolerance, the signature wrong, the secret unusable, or the
 * body not an event.
 */
export type WebhookVerificationReason =
    | 'missing_headers'
    | 'bad_timestamp'
    | 'bad_signature'
    | 'bad_secret'
    | 'bad_payload'

/** A delivery that must be refused (answer 400 or 401). */
export class WebhookVerificationError extends Error {
    /** `WebhookVerificationError`. */
    override readonly name: string = 'WebhookVerificationError'

    /**
     * Made by {@link Webhook.verify} for a delivery to refuse.
     *
     * @param reason - Why the delivery was refused.
     * @param message - The same in English.
     */
    constructor(
        /** Why the delivery was refused. */
        readonly reason: WebhookVerificationReason,
        message: string
    ) {
        super(message)
    }
}

/** Options of {@link Webhook}. */
export interface WebhookOptions {
    /** How far a delivery's timestamp may be from now, in seconds. Default 300. */
    toleranceSeconds?: number
    /** The clock (tests). */
    now?: () => Date
}

/** The Standard Webhooks headers. */
export const WEBHOOK_HEADERS = {
    /** The delivery's id: deduplicate on the event's `id` instead. */
    id: 'webhook-id',
    /** When it was signed, Unix seconds. */
    timestamp: 'webhook-timestamp',
    /** `v1,<base64>` signatures, space-separated. */
    signature: 'webhook-signature',
} as const

const encoder = new TextEncoder()

/**
 * Verifies the deliveries Evide signs per Standard Webhooks
 * (https://www.standardwebhooks.com): HMAC-SHA256 over
 * `{webhook-id}.{webhook-timestamp}.{body}` with the endpoint's `whsec_`
 * secret, in `webhook-signature` as `v1,<base64>`. During a secret rotation
 * the header carries two signatures; pass both secrets (the new one first)
 * and either verifies.
 *
 * ```ts
 * const wh = new Webhook([process.env.EVIDE_WEBHOOK_SECRET!])
 * const event = await wh.verify(rawBody, request.headers)
 * switch (event.type) {
 *     case 'document.paid': markPaid(event.data.document.id); break
 * }
 * ```
 *
 * Pass the raw body exactly as received; deduplicate on `event.id`.
 */
export class Webhook {
    private readonly keys: Uint8Array[]
    private readonly tolerance: number
    private readonly now: () => Date
    private cryptoKeys: Promise<CryptoKey[]> | undefined

    /**
     * A verifier for one endpoint's deliveries.
     *
     * @param secrets - The endpoint's signing secret (`whsec_…`), or two
     *   during a rotation (the new one first).
     * @param options - The timestamp tolerance (default 300 s).
     * @throws {@link WebhookVerificationError} (`bad_secret`) when a secret
     *   is not a `whsec_` base64 value.
     */
    constructor(secrets: string | string[], options: WebhookOptions = {}) {
        const list = Array.isArray(secrets) ? secrets : [secrets]
        if (list.length === 0) {
            throw new WebhookVerificationError(
                'bad_secret',
                'webhook: no secret'
            )
        }
        this.keys = list.map((secret) => {
            const key = decodeBase64(secret.replace(/^whsec_/, ''))
            if (!key || key.length === 0) {
                throw new WebhookVerificationError(
                    'bad_secret',
                    'webhook: invalid signing secret'
                )
            }
            return key
        })
        this.tolerance = options.toleranceSeconds ?? 300
        this.now = options.now ?? (() => new Date())
    }

    /**
     * Checks the delivery's signature and timestamp and decodes the event.
     *
     * @param payload - The raw body exactly as received (not re-serialized
     *   JSON).
     * @param headers - The request's headers (fetch `Headers` or Node's).
     * @returns The event, typed by its `type`.
     * @throws {@link WebhookVerificationError} for a delivery to refuse
     *   (answer 400 or 401).
     */
    async verify(
        payload: string | Uint8Array | ArrayBuffer,
        headers: HeadersLike
    ): Promise<EvideEvent> {
        const id = header(headers, WEBHOOK_HEADERS.id)
        const ts = header(headers, WEBHOOK_HEADERS.timestamp)
        const sigs = header(headers, WEBHOOK_HEADERS.signature)
        if (!id || !ts || !sigs) {
            throw new WebhookVerificationError(
                'missing_headers',
                'webhook: missing webhook-id, webhook-timestamp or webhook-signature'
            )
        }
        if (!/^\d+$/.test(ts)) {
            throw new WebhookVerificationError(
                'bad_timestamp',
                'webhook: malformed timestamp'
            )
        }
        const age = this.now().getTime() / 1000 - Number(ts)
        if (age > this.tolerance || age < -this.tolerance) {
            throw new WebhookVerificationError(
                'bad_timestamp',
                'webhook: timestamp outside the tolerance'
            )
        }
        const body = bytes(payload)
        const offered = sigs
            .split(' ')
            .filter(Boolean)
            .map((s) => s.split(','))
            .filter(([version, sig]) => version === 'v1' && sig)
            .map(([, sig]) => sig as string)
        let ok = false
        for (const want of await this.signatures(id, ts, body)) {
            for (const sig of offered) {
                if (timingSafeEqual(sig, want)) ok = true
            }
        }
        if (!ok) {
            throw new WebhookVerificationError(
                'bad_signature',
                'webhook: signature does not match'
            )
        }
        try {
            return JSON.parse(new TextDecoder().decode(body)) as EvideEvent
        } catch {
            throw new WebhookVerificationError(
                'bad_payload',
                'webhook: the body is not an event'
            )
        }
    }

    /**
     * The `webhook-signature` value for a delivery, one `v1` signature per
     * secret: what Evide sends (and what a test faking a delivery needs).
     *
     * @param id - The `webhook-id`.
     * @param timestamp - When it is signed (a `Date` or Unix seconds).
     * @param payload - The body.
     * @returns The header value, `v1,<base64>` per secret.
     */
    async sign(
        id: string,
        timestamp: Date | number,
        payload: string | Uint8Array | ArrayBuffer
    ): Promise<string> {
        const ts = String(
            typeof timestamp === 'number'
                ? Math.floor(timestamp)
                : Math.floor(timestamp.getTime() / 1000)
        )
        const sigs = await this.signatures(id, ts, bytes(payload))
        return sigs.map((s) => `v1,${s}`).join(' ')
    }

    private async signatures(
        id: string,
        ts: string,
        body: Uint8Array
    ): Promise<string[]> {
        const subtle = await getSubtle()
        this.cryptoKeys ??= Promise.all(
            this.keys.map((key) =>
                subtle.importKey(
                    'raw',
                    key as BufferSource,
                    { name: 'HMAC', hash: 'SHA-256' },
                    false,
                    ['sign']
                )
            )
        )
        const prefix = encoder.encode(`${id}.${ts}.`)
        const message = new Uint8Array(prefix.length + body.length)
        message.set(prefix)
        message.set(body, prefix.length)
        const keys = await this.cryptoKeys
        return Promise.all(
            keys.map(async (key) =>
                encodeBase64(
                    new Uint8Array(
                        await subtle.sign('HMAC', key, message as BufferSource)
                    )
                )
            )
        )
    }
}

function header(headers: HeadersLike, name: string): string | undefined {
    if (typeof (headers as Headers).get === 'function') {
        return (headers as Headers).get(name) ?? undefined
    }
    const record = headers as Record<string, string | string[] | undefined>
    for (const [k, v] of Object.entries(record)) {
        if (k.toLowerCase() === name) return Array.isArray(v) ? v.join(' ') : v
    }
    return undefined
}

function bytes(payload: string | Uint8Array | ArrayBuffer): Uint8Array {
    if (typeof payload === 'string') return encoder.encode(payload)
    if (payload instanceof Uint8Array) return payload
    return new Uint8Array(payload)
}

function timingSafeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false
    let diff = 0
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
    return diff === 0
}

function decodeBase64(s: string): Uint8Array | undefined {
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 !== 0) {
        return undefined
    }
    const bin = atob(s)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
}

function encodeBase64(b: Uint8Array): string {
    let bin = ''
    for (const byte of b) bin += String.fromCharCode(byte)
    return btoa(bin)
}

async function getSubtle(): Promise<SubtleCrypto> {
    return globalThis.crypto.subtle
}
