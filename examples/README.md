# Examples of @evidecz/sdk

Small programs that use the Evide TypeScript SDK the way an integration
would. Each is self-contained: its own `package.json` and README.

| Example                   | What it shows                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| [`eet-pos`](eet-pos/)     | A till's EET outbox in CommonJS: idempotent sales, a storno, looking a sale up after a lost response, which errors to retry |
| [`invoicing`](invoicing/) | Issue an invoice idempotently, report its payment, download the PDF, list documents page by page (ESM, TypeScript)          |
| [`webhooks`](webhooks/)   | Verify webhook signatures in a plain Node server and in a fetch-style handler (Next.js, Hono, Workers)                      |

## Running one

```sh
cd eet-pos
npm install          # installs @evidecz/sdk
EVIDE_API_KEY=ak_test_… npm start
```

Use a **sandbox key** (`ak_test_…`) to try them: a sandbox organization
answers like a real one, sends EET to the Financial Administration's test
environment and sends nothing to real customers. Create one in Evide ›
Nastavení › API klíče. Keys come from the environment (`EVIDE_API_KEY`,
optionally `EVIDE_BASE_URL`); never put one into code.

Inside this repository the examples depend on the SDK by path
(`file:../..`), so they run against your local build: `(cd .. && pnpm build)`
first.

## Type checks

```sh
(cd .. && pnpm build)
npm run examples:typecheck
```

checks every example against the local build (strict TypeScript, and the
CommonJS example through JSDoc with `checkJs`).
