# Webhooks

Receive Evide's events and verify their signatures.

```sh
npm install @evidecz/sdk
EVIDE_WEBHOOK_SECRET=whsec_… npm start   # listens on :3000/webhooks/evide
```

- `src/server.ts`: a plain Node `http` server.
- `src/route.ts`: the same as a fetch-style handler, usable as a Next.js
  route handler, in Hono (`c.req.raw`), Cloudflare Workers, Deno or Bun.
- `src/handle.ts`: what to do with a verified event.

The rules:

- **Verify the raw body**, exactly as received. Parsing the JSON and
  serializing it again breaks the signature.
- **401** for a delivery that fails verification; **2xx** once handled; a
  **5xx** makes Evide retry the delivery.
- **Events may repeat and arrive out of order**: deduplicate on `event.id`,
  trust the resource's `status`.
- **Ignore event types you do not know**; new ones appear over time.
- **Rotating the secret**: `new Webhook([newSecret, oldSecret])` accepts
  either during the overlap.

The signing secret (`whsec_…`) is shown once, when you create the endpoint
in Evide › Nastavení › Webhooky.
