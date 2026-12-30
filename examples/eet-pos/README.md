# EET from a till (CommonJS)

A point-of-sale outbox that reports each sale paid in person to Evide for
EET 2.0. Evide signs the message, sends it to the Financial Administration
(FS) within your limit and keeps resending until FS confirms it with a POK.

```sh
npm install @evidecz/sdk
EVIDE_API_KEY=ak_test_… node index.js
```

What it shows (`index.js`):

- **The outbox.** Write the sale and its `idempotencyKey` in the same
  transaction as the receipt; the key names the receipt
  (`pos1:receipt:12345`), never a random value per attempt.
- **`maxRetries: 0`.** The outbox retries, so the SDK must not retry on top
  of it.
- **Which errors to retry.** No answer, 429 and 5xx: send again with the
  same key. `EET_STORNO_SALE_UNKNOWN`: send the sale first. Any other 4xx:
  a person must look.
- **A `pending` sale is Evide's job.** Mark the row done; never post it
  again to get a POK.
- **A storno** is its own record naming the sale (`stornoOfKey`). Without a
  `total` it reverses what is left of the sale, the prepaid parts too.
- **Prepaid credit.** `prepaidLoad` (urceno_cerp_zuct) and
  `prepaidDrawdown` (cerp_zuct) are parts of the total; leave them out when
  they do not apply (a 0 is refused).
- **After a lost response**, `eet.sales.getByKey()` tells whether Evide has
  the sale (`EET_SALE_NOT_FOUND`: post it again with the same key).

A sandbox has the register `SANDBOX`, numbered by Evide. On your own
register numbered by your till, also send `receiptNumber`.

The full rules: the EET guide at
https://api.evide.cz/api/v1/docs/guides/en/eet.
