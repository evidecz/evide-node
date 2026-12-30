/* eslint-disable no-console -- an example program prints what it does */
// What to do with a verified event. Events may arrive more than once and out
// of order: deduplicate on event.id and trust the resource's status.
import type { EvideEvent } from '@evidecz/sdk'

const seen = new Set<string>() // use your database in production

export async function handle(event: EvideEvent): Promise<void> {
    if (seen.has(event.id)) return
    seen.add(event.id)

    switch (event.type) {
        case 'document.paid':
            console.log('paid:', event.data.document.number)
            break
        case 'eet.sale.confirmed':
            console.log('EET confirmed:', event.data.sale.pok)
            break
        default:
            // new event types appear over time: ignore the rest
            break
    }
}
