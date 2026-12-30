# Evide SDK for TypeScript and Node

The official TypeScript SDK of the [Evide](https://evide.cz) product API
(`/api/v1`): issue invoices, report payments, record EET 2.0 sales, read
the events feed and verify webhooks. Typed from the API's OpenAPI
document, with retries, idempotency, pagination and typed errors built
in. ESM and CommonJS, no runtime dependencies.

- **API reference** (every endpoint, event and error code):
  [api.evide.cz/api/v1/docs](https://api.evide.cz/api/v1/docs)
- **Guides** (quick start, idempotency, EET, webhooks, going live):
  [api.evide.cz/api/v1/docs/guides/en](https://api.evide.cz/api/v1/docs/guides/en)
- **SDK reference** (every class, method and type of this package):
  [evide.cz/vyvojari/sdk/typescript](https://evide.cz/vyvojari/sdk/typescript/);
  your editor shows the same from the bundled TSDoc.
- **Examples** (an EET till outbox, invoicing, webhooks):
  [examples/](https://github.com/evidecz/evide-node/tree/main/examples)
- **Source and issues:** [github.com/evidecz/evide-node](https://github.com/evidecz/evide-node)

## Contents

- [Installation](#installation)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Resources and methods](#resources-and-methods)
- [Errors](#errors)
- [Retries and idempotency](#retries-and-idempotency)
- [Timeouts and cancellation](#timeouts-and-cancellation)
- [Pagination](#pagination)
- [Webhooks](#webhooks)
- [EET 2.0](#eet-20)
- [Sandbox and test keys](#sandbox-and-test-keys)
- [Logging and secrets](#logging-and-secrets)
- [TypeScript](#typescript)
- [Versioning](#versioning)
- [Support and security](#support-and-security)
- [Development](#development)
- [Contributing](#contributing)
- [Česky: rychlý start](#česky-rychlý-start)

## Installation

```sh
npm install @evidecz/sdk
# or: pnpm add @evidecz/sdk, yarn add @evidecz/sdk, bun add @evidecz/sdk
```

## Requirements

- **Node.js 20 or newer.** CI tests every change on Node 20, 22 and 24.
  The SDK supports the Node release lines the Node.js project maintains;
  Node 20 reached its end of life in April 2026 and may be dropped in a
  minor release (see [Versioning](#versioning)).
- Other server runtimes work when they have `fetch`, `AbortController`
  and Web Crypto (`crypto.randomUUID`, `crypto.subtle`), such as Bun,
  Deno and Cloudflare Workers. They are not part of CI.
- **Not in browsers.** An API key in a web page is readable by everyone
  who opens it, so `new Evide()` throws there. Call Evide from your
  server.

## Quick start

ES modules:

```ts
import { Evide } from '@evidecz/sdk'

const evide = new Evide({ apiKey: process.env.EVIDE_API_KEY })

const doc = await evide.documents.issue({
    brand: 'my-shop',
    idempotencyKey: 'order:1001', // your id of the document: retry with it
    customer: {
        type: 'b2c',
        name: 'Jana Nováková',
        country: 'CZ',
        email: 'jana@example.com',
    },
    lines: [
        {
            name: 'Konzultace',
            quantity: '1',
            unit: 'hour',
            unitPrice: '1500.00',
        },
    ],
})
console.log(doc.number, doc.status)
```

CommonJS:

```js
const { Evide } = require('@evidecz/sdk')

const evide = new Evide() // the key from EVIDE_API_KEY
```

Create the API key in Evide under **Settings › API keys**, one key per
integration and environment. The request and answer shapes of every
method are in the [API reference](https://api.evide.cz/api/v1/docs) and
in the method's types.

## Configuration

```ts
const evide = new Evide({
    apiKey: process.env.EVIDE_API_KEY,
    timeout: 10_000,
    maxRetries: 2,
})
```

| Option                    | Default                                       | What it does                                                                                       |
| ------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `apiKey`                  | `EVIDE_API_KEY`                               | The organization's API key (`ak_…`; a sandbox's `ak_test_…`). Required.                            |
| `baseURL`                 | `EVIDE_BASE_URL`, else `https://api.evide.cz` | The API's origin, without `/api/v1`. Must be https, except `localhost`, `127.0.0.1` and `[::1]`.   |
| `timeout`                 | `60000`                                       | Milliseconds per attempt. A timed-out attempt is retried.                                          |
| `maxRetries`              | `3`                                           | Retries of a retryable failure (see [Retries](#retries-and-idempotency)). `0` turns them off.      |
| `maxRetryWait`            | `30000`                                       | The longest wait between two attempts, in ms. A longer `Retry-After` ends the call with the error. |
| `fetch`                   | `globalThis.fetch`                            | Your own fetch: a proxy agent, a test double.                                                      |
| `defaultHeaders`          | `{}`                                          | Headers sent with every request.                                                                   |
| `allowInsecureHttp`       | `false`                                       | Allow a plain-http `baseURL` other than localhost (a test proxy). Never in production.             |
| `dangerouslyAllowBrowser` | `false`                                       | Run in a browser anyway: only for a tool on your own machine with a sandbox key.                   |

The constructor throws when there is no key, the base URL is invalid or
not https, or there is no `fetch`.

### Per-request options

Every method takes an options object as its last argument:

```ts
await evide.organization.get({ timeout: 5000, maxRetries: 0 })
```

| Option           | What it does                                                          |
| ---------------- | --------------------------------------------------------------------- |
| `timeout`        | Milliseconds per attempt for this call.                               |
| `maxRetries`     | Retries for this call.                                                |
| `signal`         | An `AbortSignal` that cancels the call and its retries.               |
| `headers`        | Extra headers (your own `X-Request-Id`, for example).                 |
| `idempotencyKey` | The `Idempotency-Key` of a POST that has no business key (see below). |

## Resources and methods

Methods are grouped as the API reference groups them:
`evide.documents.issue()`, `evide.documents.list()`,
`evide.documents.payments.record()`, `evide.eet.sales.record()`,
`evide.eet.sales.getByKey()`, `evide.webhooks.endpoints.create()`,
`evide.events.list()`, and so on. Path parameters come first, then the
body (or the query), then the options:

```ts
const doc = await evide.documents.get('723411443412975650')
await evide.documents.payments.record(doc.id, {
    method: 'card',
    amountMinor: doc.payableMinor,
    currency: doc.currency,
    externalRef: paymentIntent.id, // idempotent by it
})
```

Every call returns an `APIPromise`: await it for the data, or call
`withResponse()` for the HTTP details:

```ts
const { data, status, headers, requestId, created, replayed } =
    await evide.eet.sales.record(sale).withResponse()
```

For a route this SDK version does not know yet, `evide.request()` has the
same retries, timeouts and errors:

```ts
const status = await evide.request<{ enabled: boolean }>({
    method: 'GET',
    path: '/eet/status',
})
```

## Errors

Every failure is one of three classes:

| Class                  | When                                                               | Useful fields                                                                                                     |
| ---------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `EvideError`           | Evide answered with an error (an RFC 9457 problem).                | `status`, `code`, `detail`, `fields` and `violations` (on a 400), `requestId`, `traceId`, `retryAfter`, `headers` |
| `EvideConnectionError` | No answer: DNS, a refused connection, a reset.                     | `message`, `cause`                                                                                                |
| `EvideTimeoutError`    | No answer within `timeout` (a subclass of `EvideConnectionError`). | `message`, `cause`                                                                                                |

When the SDK throws, it has already retried what is safe to retry.
**Branch on `code`, never on `detail`**, which is English for people and
may change:

```ts
import { isEvideError } from '@evidecz/sdk'

try {
    await evide.documents.issue(input)
} catch (err) {
    if (isEvideError(err, 'SERIES_NOT_CONFIGURED')) {
        // the brand has no number series yet: a person must set it up
    } else if (isEvideError(err)) {
        console.error(err.status, err.code, err.detail, err.requestId)
    }
    throw err
}
```

What to do after the SDK gave up:

| Error                                       | Meaning                                                | Your move                                                         |
| ------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------- |
| `EvideConnectionError`, `EvideTimeoutError` | Evide may or may not have done the work.               | Retry later **with the same idempotency key**; it is always safe. |
| `EvideError` 429, 502, 503, 504             | Still overloaded or unavailable after the retries.     | Retry later with the same key.                                    |
| `EvideError` 409 `IDEMPOTENCY_KEY_REUSED`   | The key was used for a different request.              | A bug: never reuse a key for other data.                          |
| Any other `EvideError` 4xx                  | The data, the setup or the key's scopes need a person. | Stop and alert; quote `requestId`.                                |

Codes are open: Evide adds new ones, so treat a code you do not know by
its status. Every code is listed in the
[errors guide](https://api.evide.cz/api/v1/docs/guides/en/errors).

## Retries and idempotency

- **Retried automatically:** 429, 502, 503, 504,
  `409 IDEMPOTENCY_REQUEST_IN_PROGRESS` (the same key still running),
  network errors and timeouts, up to `maxRetries` times. The wait is
  Evide's `Retry-After` when it sends one (seconds or an HTTP date, plus
  up to a tenth of it, at most 1 s, of jitter). Otherwise it is 0.5 s,
  1 s, 2 s and so on, jittered to between half and all of it. Every wait
  is capped by `maxRetryWait`.
- **Not retried:** every other answer, a success whose body is not JSON,
  and anything after your `signal` aborted.
- **Writes are retried only when a repeat is harmless.**
    - Routes with a **business key** (`idempotencyKey` of a document or an
      EET sale, `externalRef` of a payment) answer a repeat with the first
      result; `withResponse().created` is `false` on the repeat.
    - POSTs without one (`documents.cancel`, `documents.reportEvent`,
      `vatIds.validate`, the webhook endpoint writes,
      `documents.creditNotes.create` without its `idempotencyKey`) get an
      `Idempotency-Key` made up per call and sent on every retry. Pass
      `{ idempotencyKey: jobId }` to make a retry of your whole job safe
      too.
    - A `DELETE` is retried only when it cannot have reached Evide (429, a
      refused connection).
- `evide.request()` gives a raw POST or PATCH an `Idempotency-Key` (yours
  or made up).

Running your own outbox or job queue? Pass `maxRetries: 0`, let it own
the retries, and keep the same key on every attempt.

## Timeouts and cancellation

`timeout` limits each attempt, so with retries a call can take longer
than one timeout. To bound the whole call, pass a signal:

```ts
await evide.documents.list(
    { brand: 'my-shop' },
    { signal: AbortSignal.timeout(15_000) }
)
```

An aborted signal stops the call at once: nothing more is sent, the
current attempt is cancelled and the promise rejects with the signal's
reason.

## Pagination

A list call is a page when awaited, and every item of every page when
iterated:

```ts
const page = await evide.documents.list({ brand: 'my-shop', limit: 50 })
page.data // this page's items
page.hasNextPage() // and page.getNextPage(), page.nextCursor

for await (const doc of evide.documents.list({ brand: 'my-shop' })) {
    // newest first, page after page; break to stop fetching
}

for await (const p of page.pages()) {
    console.log(p.data.length)
}
```

## Webhooks

Evide signs each delivery per [Standard Webhooks](https://www.standardwebhooks.com).
Verify it with the endpoint's `whsec_…` secret over the **raw body,
exactly as received** (not re-serialized JSON):

```ts
import { Webhook, WebhookVerificationError } from '@evidecz/sdk'

const webhook = new Webhook(process.env.EVIDE_WEBHOOK_SECRET!)
```

A fetch handler (Next.js App Router, Hono, Bun, Deno, Workers):

```ts
export async function POST(request: Request) {
    let event
    try {
        event = await webhook.verify(await request.text(), request.headers)
    } catch (err) {
        if (err instanceof WebhookVerificationError) {
            return new Response(null, { status: 400 })
        }
        throw err
    }
    switch (event.type) {
        case 'document.paid':
            await markPaid(event.data.document.id) // idempotently
            break
        case 'eet.sale.confirmed':
            await storePOK(event.data.sale)
            break
        // new event types appear: ignore the rest
    }
    return new Response(null, { status: 204 })
}
```

Express (the route needs the raw body, not `express.json()`):

```ts
app.post(
    '/webhooks/evide',
    express.raw({ type: 'application/json' }),
    async (req, res) => {
        try {
            const event = await webhook.verify(req.body, req.headers)
            await handle(event)
            res.sendStatus(204)
        } catch (err) {
            if (err instanceof WebhookVerificationError) res.sendStatus(400)
            else throw err
        }
    }
)
```

Node's `http` module:

```ts
import { createServer } from 'node:http'

createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    try {
        const event = await webhook.verify(Buffer.concat(chunks), req.headers)
        await handle(event)
        res.writeHead(204).end()
    } catch (err) {
        res.writeHead(err instanceof WebhookVerificationError ? 400 : 500).end()
    }
}).listen(3000)
```

- `verify()` throws `WebhookVerificationError` with a `reason`:
  `missing_headers`, `bad_timestamp` (more than `toleranceSeconds`,
  default 300, from now), `bad_signature` or `bad_payload`.
- Deliveries may repeat and arrive out of order: deduplicate on
  `event.id` and trust the resource's current `status`.
- **Secret rotation:** Evide signs with both secrets for the overlap, and
  `new Webhook([newSecret, oldSecret])` accepts either.
- `webhook.sign(id, timestamp, body)` produces the header value, for
  tests that fake a delivery.

## EET 2.0

Record a contact payment. Evide signs it, sends it to the Financial
Administration within the organization's limit and keeps resending until
it is confirmed:

```ts
const sale = await evide.eet.sales.record({
    idempotencyKey: 'pos1:receipt:12345', // names the receipt, never random
    register: 'POKLADNA1',
    receiptNumber: '12345',
    soldAt: new Date().toISOString(),
    total: 105000, // haléře
})
// sale.status: confirmed (sale.pok), pending (Evide keeps resending), …
```

After a lost answer, look the sale up with `evide.eet.sales.getByKey()`.
A `404 EET_SALE_NOT_FOUND` means it never arrived, so post it again with
the same key. Never post again to get a POK. Stornos, prepaid amounts
and the outbox rules are in the
[EET guide](https://api.evide.cz/api/v1/docs/guides/en/eet).

## Sandbox and test keys

A sandbox organization's key starts with `ak_test_`, and
`evide.isSandbox` is then true. A sandbox answers every route as a real
organization does. What would reach the outside world is refused with
`409 SANDBOX_NOT_ALLOWED`, and its EET sales go to the Financial
Administration's playground.

```ts
const org = await evide.organization.get()
org.sandbox // true for a sandbox
org.apiKey // the calling key: name, scopes, brands, expiry
await evide.sandbox.reset({ confirmName: 'Acme – test' }) // scope sandbox:reset
```

Check `isSandbox` at start-up if your configuration could mix keys up.

## Logging and secrets

The SDK logs nothing by itself. Printing the client or any resource
(`console.log`, `util.inspect`, `JSON.stringify`) never shows the API
key, which lives in a private field of the transport. Errors carry the
request id, never the key. Log `err.requestId` with your errors and quote
it to support.

## TypeScript

Every request and answer type is exported, named after the operation:

```ts
import type {
    EetResource,
    EventOf,
    EvideEvent,
    RecordEetSaleData,
    RecordEetSaleResponse,
} from '@evidecz/sdk'

type NewSale = RecordEetSaleData['body']
type Sale = RecordEetSaleResponse
type Paid = EventOf<'document.paid'> // event.data typed for that type

function onEvent(event: EvideEvent) {
    switch (event.type) {
        case 'document.paid':
            event.data.document // narrowed
    }
}
```

Enumerations are open: a status or code Evide adds later still
type-checks as a `string`. `operations` and `operationMethods` describe
every operation (method, path, pagination, idempotency) for tooling.

## Versioning

- The package follows [semantic versioning](https://semver.org). While
  it is **0.x**, a breaking change bumps the minor version (0.2 to 0.3)
  and a fix or addition the patch. From 1.0, breaking changes bump the
  major.
- Each version's changes are in [CHANGELOG.md](CHANGELOG.md).
- The API itself is versioned separately (`/api/v1`). New fields, events
  and codes appear without notice and are not breaking; see the
  [versioning guide](https://api.evide.cz/api/v1/docs/guides/en/versioning).
- The SDK sends its version with every request (`X-Office-SDK`,
  `User-Agent`), so Evide can tell you when a version needs upgrading.

## Support and security

- Questions and bugs: **podpora@evide.cz**, with the `requestId` of the
  call (never your API key).
- Security vulnerabilities: see [SECURITY.md](SECURITY.md).

## Development

The SDK is developed in Evide's repository (`sdks/typescript`) and
mirrored to [github.com/evidecz/evide-node](https://github.com/evidecz/evide-node).

```sh
pnpm install
pnpm generate   # src/generated from backend/docs/openapi/machine_swagger.json
                # (Evide's repository only)
pnpm check      # typecheck, lint, tests with coverage, build, package checks,
                # packed-tarball smoke test, TypeDoc
pnpm run docs   # the SDK reference as HTML in docs-site/
```

- `src/generated` is generated and committed: `types.gen.ts` by
  `@hey-api/openapi-ts` (pinned), `resources.gen.ts` and
  `resource-types.gen.ts` by `scripts/generate-resources.mjs` (resource
  classes from `x-sdk-group` and `x-sdk-name`, `x-pagination`,
  `x-idempotency`). Never edit them. Everything else in `src` is the
  hand-written runtime.
- The conformance suite (`sdks/conformance`) runs the same cases against
  this SDK and the other SDKs on a real backend.
- The SDK reference (`docs-site/`) is published by Evide's website at
  [evide.cz/vyvojari/sdk/typescript](https://evide.cz/vyvojari/sdk/typescript/).
- Releases: a version that reaches Evide's repository with its CHANGELOG
  entry is tagged `v<version>` on the mirror, and
  `.github/workflows/release.yml` publishes it to npm with trusted
  publishing and provenance, then creates the GitHub release.

## Contributing

Issues and pull requests are welcome on
[github.com/evidecz/evide-node](https://github.com/evidecz/evide-node).
The repository is a mirror: a pull request is applied upstream and comes
back with the next mirror push. See [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Česky: rychlý start

Oficiální SDK pro produktové API Evide (`/api/v1`) v TypeScriptu:
vystavení dokladů, hlášení plateb, evidence tržeb (EET), události a
ověření webhooků. Node 20+, ESM i CommonJS, bez závislostí.

```sh
npm install @evidecz/sdk
```

```ts
import { Evide, isEvideError } from '@evidecz/sdk'

const evide = new Evide({ apiKey: process.env.EVIDE_API_KEY })

// Evidence tržby: opakujte se stejným idempotencyKey, nikdy s novým.
const trzba = await evide.eet.sales.record({
    idempotencyKey: 'uctenka:12345',
    register: 'POKLADNA1',
    receiptNumber: '12345',
    soldAt: new Date().toISOString(),
    total: 105000, // v haléřích
})

// Všechny doklady značky, stránku po stránce:
for await (const doklad of evide.documents.list({ brand: 'bookitive' })) {
    console.log(doklad.number)
}

// Chyby: větvete podle kódu, ne podle textu.
try {
    await evide.eet.sales.getByKey('uctenka:99999')
} catch (err) {
    if (isEvideError(err, 'EET_SALE_NOT_FOUND')) {
        // tržba nedorazila: pošlete ji znovu se stejným klíčem
    }
}
```

- Klíč API vytvoří správce organizace v Evide (Nastavení › API klíče).
  Klíč testovací organizace začíná `ak_test_` (`evide.isSandbox`).
- Odpovědi 429, 502, 503, 504 a výpadky sítě SDK samo zopakuje (podle
  `Retry-After`), zápisy jen tehdy, když je to bezpečné (obchodní klíč
  nebo `Idempotency-Key`). Máte vlastní frontu? Nastavte `maxRetries: 0`.
- Webhooky ověřte třídou `Webhook` s tajemstvím `whsec_…` koncového bodu
  nad nezměněným tělem požadavku; při rotaci tajemství předejte obě.
- Při hlášení chyby podpoře (podpora@evide.cz) uveďte `err.requestId`.
