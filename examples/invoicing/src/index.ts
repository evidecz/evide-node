/* eslint-disable no-console -- an example program prints what it does */
// Issue an invoice, report its payment, download the PDF and list documents.
// Run: EVIDE_API_KEY=ak_test_… EVIDE_BRAND=<brand key> npm start
import { writeFile } from 'node:fs/promises'

import { Evide, isEvideError } from '@evidecz/sdk'

if (!process.env.EVIDE_API_KEY) {
    console.error('Set EVIDE_API_KEY (a sandbox key, ak_test_…, to try it).')
    process.exit(1)
}

const evide = new Evide({
    apiKey: process.env.EVIDE_API_KEY,
    baseURL: process.env.EVIDE_BASE_URL,
})

const brand = process.env.EVIDE_BRAND ?? 'default'

async function main(): Promise<void> {
    // Your order's id makes the call safe to repeat: the same
    // idempotencyKey returns the invoice issued the first time (200).
    const orderId = `order-${Date.now()}`
    const { data: invoice, replayed } = await evide.documents
        .issue({
            brand,
            idempotencyKey: orderId,
            externalRef: orderId,
            customer: {
                type: 'b2b',
                name: 'Příklad s.r.o.',
                companyId: '27074358',
                country: 'CZ',
                email: 'fakturace@example.com',
            },
            lines: [
                {
                    name: 'Konzultace',
                    quantity: '2',
                    unit: 'h',
                    unitPrice: '1500.00',
                    vatRate: 'general',
                },
            ],
            paymentMethod: 'bankTransfer',
        })
        .withResponse()
    console.log(
        `${replayed ? 'already issued' : 'issued'} ${invoice.number}, to pay ${invoice.payableMinor / 100} ${invoice.currency}`
    )

    // A payment you took yourself (a card terminal, Stripe…). externalRef is
    // your payment's id: reporting it again changes nothing.
    await evide.documents.payments.record(invoice.id, {
        method: 'card',
        amountMinor: invoice.payableMinor,
        currency: invoice.currency,
        externalRef: `pay-${orderId}`,
    })

    // The archived PDF, byte for byte.
    const pdf = await evide.documents.pdf(invoice.id)
    await writeFile(
        `${invoice.number}.pdf`,
        Buffer.from(await pdf.arrayBuffer())
    )

    // Every document of the brand, newest first, page by page behind the scenes.
    let count = 0
    for await (const doc of evide.documents.list({ brand, limit: 50 })) {
        if (++count > 10) break
        console.log(doc.number, doc.status)
    }
}

main().catch((err: unknown) => {
    if (isEvideError(err, 'SERIES_NOT_CONFIGURED')) {
        console.error(
            `No number series for brand "${brand}" yet: set it up in Evide.`
        )
    } else if (isEvideError(err)) {
        // Branch on the code, never on the text; quote the request id to support.
        console.error(err.status, err.code, err.detail, err.requestId)
    } else {
        console.error(err)
    }
    process.exitCode = 1
})
