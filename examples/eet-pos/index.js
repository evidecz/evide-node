// @ts-check
/* eslint-disable @typescript-eslint/no-require-imports, no-console -- a CommonJS example program */
// A till's EET outbox (CommonJS). Every receipt paid in person is written
// into the outbox together with the receipt; this worker reports the rows to
// Evide, which signs them, sends them to the Financial Administration (FS)
// and keeps resending until FS confirms. Run: EVIDE_API_KEY=ak_test_… node index.js
'use strict'

const { Evide, EvideConnectionError, isEvideError } = require('@evidecz/sdk')

if (!process.env.EVIDE_API_KEY) {
    console.error('Set EVIDE_API_KEY (a sandbox key, ak_test_…, to try it).')
    process.exit(1)
}

// The outbox retries, so the SDK must not retry on top of it.
const evide = new Evide({
    apiKey: process.env.EVIDE_API_KEY,
    baseURL: process.env.EVIDE_BASE_URL,
    timeout: 5000,
    maxRetries: 0,
})

/**
 * A row of the outbox, written in the same transaction as the receipt.
 * @typedef {object} OutboxRow
 * @property {string} key       the sale's idempotencyKey: names the receipt, never random
 * @property {import('@evidecz/sdk').RecordEetSale} sale
 * @property {'new' | 'retry' | 'done' | 'needs_person'} state
 * @property {string} [pok]
 * @property {string} [error]
 */

/**
 * Whether a failed request may be sent again with the same key.
 * 429, 5xx and no answer at all: yes. Any other 4xx: the data or the setup
 * needs a person (EET_STORNO_SALE_UNKNOWN only means "send the sale first").
 * @param {unknown} err
 */
function retryable(err) {
    if (err instanceof EvideConnectionError) return true // also a timeout
    if (!isEvideError(err)) return false
    if (err.code === 'EET_STORNO_SALE_UNKNOWN') return true
    return err.status === 429 || err.status >= 500
}

/** @param {OutboxRow} row */
async function report(row) {
    try {
        const sale = await evide.eet.sales.record(row.sale)
        // confirmed (with a POK) or pending: Evide resends a pending one
        // itself, so never post it again to get a POK.
        row.state = 'done'
        row.pok = sale.pok ?? undefined
        console.log(`${row.key}: ${sale.status}`, sale.pok ?? '')
    } catch (err) {
        if (retryable(err)) {
            row.state = 'retry'
        } else {
            row.state = 'needs_person'
        }
        row.error = err instanceof Error ? err.message : String(err)
        console.error(`${row.key}: ${row.state}: ${row.error}`)
    }
}

/**
 * After a lost response the outbox does not know whether Evide has the
 * sale. Looking it up by key tells; posting again with the key is safe too.
 * @param {string} key
 */
async function lookUp(key) {
    try {
        const sale = await evide.eet.sales.getByKey(key)
        return sale
    } catch (err) {
        if (isEvideError(err, 'EET_SALE_NOT_FOUND')) return undefined
        throw err
    }
}

async function main() {
    const receipt = String(Date.now())

    /** @type {OutboxRow[]} */
    const outbox = [
        {
            key: `pos1:receipt:${receipt}`,
            state: 'new',
            sale: {
                idempotencyKey: `pos1:receipt:${receipt}`,
                register: 'SANDBOX', // the register's code in Evide
                soldAt: new Date().toISOString(),
                total: 105000, // haléře: 1 050 Kč
                prepaidLoad: 100000, // 1 000 Kč of it tops up credit
            },
        },
        {
            // a return: its own record, naming the sale it reverses;
            // without total it reverses what is left of the sale
            key: `pos1:storno:${receipt}`,
            state: 'new',
            sale: {
                idempotencyKey: `pos1:storno:${receipt}`,
                register: 'SANDBOX',
                soldAt: new Date().toISOString(),
                stornoOfKey: `pos1:receipt:${receipt}`,
                reason: 'refund',
            },
        },
    ]

    for (const row of outbox) await report(row)

    const sale = await lookUp(`pos1:receipt:${receipt}`)
    console.log(
        'looked up:',
        sale ? `${sale.status} ${sale.pok ?? ''}` : 'never arrived'
    )
}

main().catch((err) => {
    console.error(err)
    process.exitCode = 1
})
