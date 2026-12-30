// `pnpm generate` reads the product API's OpenAPI document, which lives in
// Evide's repository (backend/docs/openapi), not in the public mirror of
// this SDK. Outside Evide's repository it stops here with a clear message
// instead of a missing-file stack trace.
import { existsSync } from 'node:fs'

const spec = new URL(
    '../../../backend/docs/openapi/machine_swagger.json',
    import.meta.url
)
if (!existsSync(spec)) {
    console.error(
        "pnpm generate runs only in Evide's repository (sdks/typescript), " +
            'where the OpenAPI document is. src/generated is committed: ' +
            'nothing to generate in this mirror.'
    )
    process.exit(1)
}
