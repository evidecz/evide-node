// The README's examples, type-checked (pnpm typecheck), never run.
import {
    Evide,
    isEvideError,
    type IssueDocument,
    Webhook,
    WebhookVerificationError,
} from '../src/index.js'

declare function markPaid(id: string): Promise<void>
declare function storePOK(sale: unknown): Promise<void>

export async function quickStart(input: IssueDocument) {
    const evide = new Evide({ apiKey: process.env.EVIDE_API_KEY })
    const sale = await evide.eet.sales.record({
        idempotencyKey: 'receipt:12345',
        register: 'POKLADNA1',
        receiptNumber: '12345',
        soldAt: new Date().toISOString(),
        total: 105000,
    })
    void sale.status
    const doc = await evide.documents.get('723411443412975650')
    await evide.documents.payments.record(doc.id, {
        method: 'card',
        amountMinor: doc.payableMinor,
        currency: doc.currency,
        externalRef: 'pi_1',
    })
    const page = await evide.documents.list({ brand: 'bookitive', limit: 50 })
    void page.data
    for await (const d of evide.documents.list({ brand: 'bookitive' })) {
        void d.number
    }
    try {
        await evide.documents.issue(input)
    } catch (err) {
        if (isEvideError(err, 'SERIES_NOT_CONFIGURED')) return
        if (isEvideError(err)) {
            void [err.status, err.code, err.detail, err.requestId]
        }
        throw err
    }
    const { data, created, replayed, requestId } = await evide.eet.sales
        .record(sale as never)
        .withResponse()
    void [data.pok, created, replayed, requestId]
}

const webhook = new Webhook('whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw')

export async function POST(request: Request) {
    const body = await request.text()
    let event
    try {
        event = await webhook.verify(body, request.headers)
    } catch (err) {
        if (err instanceof WebhookVerificationError) {
            return new Response(null, { status: 401 })
        }
        throw err
    }
    switch (event.type) {
        case 'document.paid':
            await markPaid(event.data.document.id)
            break
        case 'eet.sale.confirmed':
            await storePOK(event.data.sale)
            break
    }
    return new Response(null, { status: 204 })
}
