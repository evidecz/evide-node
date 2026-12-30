# Security

## Reporting a vulnerability

Please report a vulnerability in this SDK or in the Evide API privately,
by e-mail to **podpora@evide.cz** (Evide's published security contact,
[evide.cz/.well-known/security.txt](https://evide.cz/.well-known/security.txt)).
Do not open a public issue. Our disclosure policy is
[evide.cz/zabezpeceni/#clanek-8](https://evide.cz/zabezpeceni/#clanek-8).

<!-- TODO(owner): switch to security@evide.cz once that mailbox exists
     (website/src/content/settings/globals.md has the same TODO). -->

Include what you found, how to reproduce it and the SDK version
(`VERSION`). Never send a real API key; a sandbox key (`ak_test_…`) is
enough to show a problem.

## Supported versions

Fixes go into the newest release. While the SDK is 0.x, only the newest
minor version gets them; upgrade to receive a fix.

## What the SDK does to keep your key safe

- The API key stays in a private field: printing or serializing the
  client never shows it, and errors never contain it.
- It refuses plain-http base URLs other than localhost, and refuses to
  run in a browser, where a key would be public.
- It has no runtime dependencies.
- Webhook signatures are compared in constant time, and a delivery whose
  timestamp is outside the tolerance is refused (replay protection).
