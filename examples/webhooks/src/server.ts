/* eslint-disable no-console -- an example program prints what it does */
// A plain Node http server receiving Evide webhooks.
// Run: EVIDE_WEBHOOK_SECRET=whsec_… npm start, then point an endpoint at
// http://<host>:3000/webhooks/evide (Evide › Nastavení › Webhooky).
import { createServer } from 'node:http'

import { Webhook, WebhookVerificationError } from '@evidecz/sdk'

import { handle } from './handle.ts'

const secret = process.env.EVIDE_WEBHOOK_SECRET
if (!secret) {
    console.error(
        'Set EVIDE_WEBHOOK_SECRET (whsec_…, shown when you create the endpoint).'
    )
    process.exit(1)
}
// During a secret rotation pass both: new Webhook([newSecret, oldSecret]).
const webhook = new Webhook(secret)

const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/webhooks/evide') {
        res.writeHead(404).end()
        return
    }
    // The signature covers the raw body, exactly as received: read the
    // bytes yourself, never a re-serialized JSON body.
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const body = Buffer.concat(chunks).toString('utf8')

    try {
        const event = await webhook.verify(body, req.headers)
        await handle(event)
        res.writeHead(204).end()
    } catch (err) {
        if (err instanceof WebhookVerificationError) {
            res.writeHead(401).end()
            return
        }
        console.error(err)
        res.writeHead(500).end() // Evide retries a failed delivery
    }
})

server.listen(Number(process.env.PORT ?? 3000), () => {
    console.log('listening on', server.address())
})
