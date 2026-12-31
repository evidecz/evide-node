# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); the versions
[semantic versioning](https://semver.org) (0.x until the first integrations have run on it;
the package version equals the runtime constant, checked by a test).

## Unreleased

- `PushReceivedDocument.pdf` is a `string` (the PDF in base64), as the server has always
  read it; the type said `number[]`, which the server never accepted.

## 0.3.0

- The SDK names itself in the `X-Evide-SDK` request header.
- A register's `numbering` is `client` or `evide` (Evide numbers the receipts).

## 0.2.0

The first public release of the official TypeScript / Node.js SDK for the Evide API.

- Every operation of the Evide API (`/api/v1`): documents, payments, customers, received
  documents, EET 2.0 sales, webhooks and the events feed, grouped as the API reference groups
  them (`evide.documents.issue()`, `evide.eet.sales.record()`, …).
- Retries of 429, 502, 503, 504, network errors and timeouts with `Retry-After` and jitter;
  writes are retried only when safe (business keys, or an `Idempotency-Key` per call).
- Typed errors (`EvideError` with `status`, `code`, `requestId`; `EvideConnectionError`,
  `EvideTimeoutError`), cancellation with `AbortSignal`, per-call timeouts and options.
- Pagination as pages or as an async iterator over every item.
- Standard Webhooks signature verification (`Webhook`), secret rotation included.
- Sandbox detection (`ak_test_` keys), `withResponse()` to tell a first answer from a replay.
- ES modules and CommonJS, full TypeScript types, no runtime dependencies; Node 20, 22 and 24
  and fetch-based runtimes.
- A TypeDoc reference, runnable examples (an EET till, invoicing, webhooks), and releases
  from tags with npm trusted publishing and provenance.
