// The same in a fetch-style handler: a Next.js route handler
// (app/webhooks/evide/route.ts), Hono, Cloudflare Workers, Deno, Bun…
import { Webhook, WebhookVerificationError } from '@evidecz/sdk'

import { handle } from './handle.ts'

// Fails at start-up when the secret is missing or malformed, not per request.
const webhook = new Webhook(process.env.EVIDE_WEBHOOK_SECRET as string)

export async function POST(request: Request): Promise<Response> {
    const body = await request.text() // the raw body, exactly as received
    try {
        const event = await webhook.verify(body, request.headers)
        await handle(event)
        return new Response(null, { status: 204 })
    } catch (err) {
        if (err instanceof WebhookVerificationError) {
            return new Response(null, { status: 401 })
        }
        throw err // a 5xx: Evide retries the delivery
    }
}

// Hono: app.post('/webhooks/evide', (c) => POST(c.req.raw))
