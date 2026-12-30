// Packs the SDK as npm would publish it and installs the tarball into a
// throwaway CommonJS project and a throwaway ES module project: each
// requires / imports it, builds a client and type-checks a TypeScript file
// against the packed types (node16 resolution from .cts and .mts). Catches
// what unit tests cannot: a missing file in "files", a broken exports map,
// types that do not resolve for one module system.
//
// Run after `pnpm build` (pnpm check does): node scripts/smoke-pack.mjs
import { execFileSync } from 'node:child_process'
import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
const work = mkdtempSync(join(tmpdir(), 'evide-sdk-smoke-'))

const run = (cmd, args, cwd) =>
    execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] })
        .toString()
        .trim()

try {
    run('npm', ['pack', '--silent', '--pack-destination', work], root)
    const tarball = readdirSync(work).find((f) => f.endsWith('.tgz'))
    if (!tarball) throw new Error('npm pack wrote no tarball')
    const tgz = join(work, tarball)

    const project = (name, type, files) => {
        const dir = join(work, name)
        mkdirSync(dir)
        writeFileSync(
            join(dir, 'package.json'),
            JSON.stringify({ name, private: true, type })
        )
        for (const [file, text] of Object.entries(files)) {
            writeFileSync(join(dir, file), text)
        }
        // The SDK has no runtime dependencies: nothing is fetched.
        run(
            'npm',
            [
                'install',
                '--silent',
                '--no-audit',
                '--no-fund',
                '--offline',
                tgz,
            ],
            dir
        )
        return dir
    }

    const check = `
        if (typeof Evide !== 'function') throw new Error('no Evide')
        const evide = new Evide({ apiKey: 'ak_test_smoke', maxRetries: 0 })
        if (!evide.isSandbox) throw new Error('not a sandbox key')
        for (const fn of [evide.eet.sales.record, evide.eet.sales.getByKey, evide.organization.get, evide.documents.list]) {
            if (typeof fn !== 'function') throw new Error('missing method')
        }
        if (typeof isEvideError !== 'function' || typeof Webhook !== 'function') throw new Error('missing export')
        if (!(new EvideError(404, new Headers(), { status: 404, code: 'X' }) instanceof Error)) throw new Error('EvideError')
        if (typeof VERSION !== 'string') throw new Error('VERSION')
    `
    const typed = `
        const evide = new Evide({ apiKey: 'ak_test_smoke' })
        const sale: Promise<RecordEetSaleResponse> = (async () =>
            evide.eet.sales.record({
                idempotencyKey: 's:1',
                register: 'R1',
                soldAt: '2027-01-01T10:00:00+01:00',
                total: 100,
            }))()
        const err: unknown = null
        if (isEvideError(err, 'EET_SALE_NOT_FOUND')) {
            const status: number = err.status
            const code: string | undefined = err.code
            void status
            void code
        }
        void sale
    `
    const tsconfig = JSON.stringify({
        compilerOptions: {
            strict: true,
            noEmit: true,
            target: 'ES2022',
            lib: ['ES2022', 'DOM'],
            module: 'Node16',
            moduleResolution: 'Node16',
            skipLibCheck: false,
            types: [],
        },
    })

    const cjs = project('cjs', 'commonjs', {
        'index.js': `const { Evide, EvideError, isEvideError, Webhook, VERSION } = require('@evidecz/sdk')\n${check}\nconsole.log('cjs ok', VERSION)\n`,
        'typed.cts': `import { Evide, isEvideError, type RecordEetSaleResponse } from '@evidecz/sdk'\n${typed}\n`,
        'tsconfig.json': tsconfig,
    })
    const esm = project('esm', 'module', {
        'index.js': `import { Evide, EvideError, isEvideError, Webhook, VERSION } from '@evidecz/sdk'\nimport Default from '@evidecz/sdk'\nif (Default !== Evide) throw new Error('default export')\n${check}\nconsole.log('esm ok', VERSION)\n`,
        'typed.mts': `import { Evide, isEvideError, type RecordEetSaleResponse } from '@evidecz/sdk'\n${typed}\n`,
        'tsconfig.json': tsconfig,
    })

    for (const dir of [cjs, esm]) {
        console.log(run('node', ['index.js'], dir))
        run('node', [tsc, '-p', 'tsconfig.json'], dir)
    }
    console.log(`types ok (node16 from CJS and ESM); ${tarball}`)
} finally {
    rmSync(work, { recursive: true, force: true })
}
