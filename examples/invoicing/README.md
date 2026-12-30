# Invoicing (ESM, TypeScript)

Issue an invoice, report its payment, download the PDF and list documents.

```sh
npm install @evidecz/sdk
EVIDE_API_KEY=ak_test_… EVIDE_BRAND=<brand key> npm start
```

(`npm start` runs the TypeScript directly with Node 22.6+'s type
stripping; in your project compile it as usual.)

What it shows (`src/index.ts`):

- **Idempotent issuing.** Your order's id as `idempotencyKey`: the same call
  again returns the invoice issued the first time (`replayed: true`), so a
  retry never issues twice.
- **Reporting a payment** you took yourself with `externalRef`, your
  payment's id: reporting it again changes nothing.
- **The PDF**, byte for byte as archived.
- **Pagination.** `for await` over `documents.list()` walks every page.
- **Errors.** Branch on `err.code`; quote `err.requestId` to support.

The brand key is the one set up in Evide (Nastavení › Značky); a brand
needs a number series before it can issue.
