/* eslint-disable no-console -- an example program prints what it does */
// Type-checks every example against the SDK built in ../dist
// (cd .. && pnpm build first). Each example's node_modules/@evidecz/sdk is
// linked to the SDK, as npm's "file:../.." would; nothing is downloaded.
import { execFileSync } from 'node:child_process'
import {
    existsSync,
    mkdirSync,
    readdirSync,
    rmSync,
    symlinkSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const examples = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sdk = resolve(examples, '..')
const tsc = join(sdk, 'node_modules', 'typescript', 'bin', 'tsc')

if (!existsSync(join(sdk, 'dist', 'cjs', 'index.d.ts'))) {
    console.error('Build the SDK first: (cd .. && pnpm build)')
    process.exit(1)
}

let failed = false
for (const name of readdirSync(examples)) {
    const dir = join(examples, name)
    if (!existsSync(join(dir, 'tsconfig.json'))) continue
    const link = join(dir, 'node_modules', '@evidecz', 'sdk')
    rmSync(link, { force: true, recursive: true })
    mkdirSync(dirname(link), { recursive: true })
    symlinkSync(relative(dirname(link), sdk), link, 'dir')
    try {
        execFileSync(
            process.execPath,
            [tsc, '-p', join(dir, 'tsconfig.json')],
            {
                stdio: 'inherit',
            }
        )
        console.log(`ok    ${name}`)
    } catch {
        console.log(`FAIL  ${name}`)
        failed = true
    }
}
process.exit(failed ? 1 : 0)
