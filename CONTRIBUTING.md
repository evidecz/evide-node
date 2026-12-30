# Contributing

Thank you for helping with the Evide SDK for TypeScript.

## This repository is a mirror

The SDK is developed in Evide's own repository (`sdks/typescript`),
next to the API it is generated from, and every change is mirrored
here automatically. That is why:

- **Issues are welcome here**: bugs, missing features, unclear docs.
  Use the templates; never paste an API key or a webhook secret.
- **Pull requests are welcome too, but are not merged here.** We apply
  the change upstream (with credit in the commit) and it comes back with
  the next mirror push; then the pull request is closed.
- **Security vulnerabilities** go to podpora@evide.cz, not to an issue:
  see [SECURITY.md](SECURITY.md).

## Working on it

Node 20 or newer and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm check      # typecheck, lint, tests with coverage, build, package
                # checks, packed-tarball smoke test, TypeDoc
pnpm build && node examples/scripts/typecheck.mjs   # the examples
```

- `src/generated` is generated from the API's OpenAPI document in
  Evide's repository and committed; do not edit it (`pnpm generate`
  works only upstream). A change to an endpoint's types belongs in the
  API, not here.
- Everything else in `src` is the hand-written runtime: transport,
  retries, errors, pagination, webhooks. Add a test with every change;
  `pnpm check` enforces the coverage floor.
- Keep it free of runtime dependencies.

## Releases

A version is released when it reaches Evide's repository with its
`CHANGELOG.md` entry: the mirror pushes the tag `v<version>`, and
`.github/workflows/release.yml` publishes it to npm (trusted publishing,
with provenance) and creates the GitHub release.
