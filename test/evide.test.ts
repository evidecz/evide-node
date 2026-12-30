import { existsSync, readFileSync } from 'node:fs'
import { inspect } from 'node:util'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    DEFAULT_BASE_URL,
    Evide,
    operationMethods,
    operations,
    VERSION,
} from '../src/index.js'

// The product API's OpenAPI document exists only in Evide's repository
// (the SDK is mirrored to a public repository without it): the test that
// compares the SDK with it runs there and is skipped elsewhere.
const specURL = new URL(
    '../../../backend/docs/openapi/machine_swagger.json',
    import.meta.url
)
const spec = existsSync(specURL)
    ? (JSON.parse(readFileSync(specURL, 'utf8')) as { paths: object })
    : undefined

describe('Evide', () => {
    it('knows a sandbox key', () => {
        expect(new Evide({ apiKey: 'ak_test_abc' }).isSandbox).toBe(true)
        expect(new Evide({ apiKey: 'ak_live' }).isSandbox).toBe(false)
        expect(() => new Evide({ apiKey: '' })).toThrow(/no API key/)
    })

    it('never prints the API key', () => {
        const evide = new Evide({ apiKey: 'ak_live_secret' })
        const dumps = [
            inspect(evide, { depth: 20, showHidden: true }),
            inspect(evide.eet.sales, { depth: 20, showHidden: true }),
            JSON.stringify(evide),
            JSON.stringify(evide.eet),
            String(evide),
        ]
        for (const d of dumps) expect(d).not.toContain('ak_')
    })

    it('wants https except locally', () => {
        expect(
            () => new Evide({ apiKey: 'ak_x', baseURL: 'http://evide.test' })
        ).toThrow(/not https/)
        expect(
            new Evide({
                apiKey: 'ak_x',
                baseURL: 'http://evide.test',
                allowInsecureHttp: true,
            }).baseURL
        ).toBe('http://evide.test')
        expect(
            new Evide({ apiKey: 'ak_x', baseURL: 'http://localhost:8080' })
                .baseURL
        ).toBe('http://localhost:8080')
    })

    it('gives a raw POST a fresh key per call', async () => {
        const keys: (string | null)[] = []
        const evide = new Evide({
            apiKey: 'ak_x',
            baseURL: 'http://127.0.0.1:1',
            fetch: (async (_: string, init: RequestInit) => {
                keys.push(new Headers(init.headers).get('idempotency-key'))
                return new Response('{}')
            }) as typeof fetch,
        })
        await evide.request({ method: 'POST', path: '/x', body: {} })
        await evide.request({ method: 'POST', path: '/x', body: {} })
        await evide.request({ method: 'GET', path: '/x' })
        expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/)
        expect(keys[1]).not.toBe(keys[0])
        expect(keys[2]).toBeNull()
    })

    it('calls the base URL with /api/v1 once', async () => {
        const urls: string[] = []
        const evide = new Evide({
            apiKey: 'ak_x',
            baseURL: 'http://127.0.0.1:1/api/v1/',
            fetch: (async (input: string) => {
                urls.push(input)
                return new Response('{"id":"1"}')
            }) as typeof fetch,
        })
        await evide.organization.get()
        await evide.request({
            method: 'GET',
            path: '/eet/status',
            query: { a: 1 },
        })
        expect(urls).toEqual([
            'http://127.0.0.1:1/api/v1/org',
            'http://127.0.0.1:1/api/v1/eet/status?a=1',
        ])
    })

    it.skipIf(!spec)(
        'has a method for every operation of the reference',
        () => {
            const evide = new Evide({ apiKey: 'ak_x' }) as unknown as Record<
                string,
                unknown
            >
            const ids: string[] = []
            for (const item of Object.values(spec!.paths) as object[]) {
                for (const op of Object.values(item) as {
                    operationId?: string
                }[]) {
                    if (op.operationId) ids.push(op.operationId)
                }
            }
            expect(Object.keys(operations).sort()).toEqual(ids.sort())
            for (const id of ids) {
                const [group, name] =
                    operationMethods[id as keyof typeof operationMethods]
                const resource = group
                    .split('.')
                    .reduce<unknown>(
                        (o, k) => (o as Record<string, unknown>)[k],
                        evide
                    ) as Record<string, unknown>
                expect(typeof resource[name], `${id}`).toBe('function')
            }
        }
    )

    it('sends its version, the one in package.json', () => {
        const pkg = JSON.parse(
            readFileSync(new URL('../package.json', import.meta.url), 'utf8')
        )
        expect(VERSION).toBe(pkg.version)
    })
})

describe('browsers', () => {
    it('refuses to run in a browser unless allowed', () => {
        const g = globalThis as { window?: unknown; process?: unknown }
        const proc = g.process
        g.window = { document: {} }
        Object.defineProperty(globalThis, 'process', {
            value: undefined,
            configurable: true,
        })
        try {
            expect(() => new Evide({ apiKey: 'ak_x' })).toThrow(
                /dangerouslyAllowBrowser/
            )
            expect(
                new Evide({ apiKey: 'ak_x', dangerouslyAllowBrowser: true })
                    .isSandbox
            ).toBe(false)
        } finally {
            delete g.window
            Object.defineProperty(globalThis, 'process', {
                value: proc,
                configurable: true,
            })
        }
    })
})

describe('configuration', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
        vi.unstubAllGlobals()
    })

    it('reads EVIDE_API_KEY and EVIDE_BASE_URL when not passed', async () => {
        vi.stubEnv('EVIDE_API_KEY', 'ak_test_from_env')
        vi.stubEnv('EVIDE_BASE_URL', 'http://localhost:9000')
        const seen: { url: string; auth: string | null }[] = []
        const evide = new Evide({
            fetch: (async (input: string, init: RequestInit) => {
                seen.push({
                    url: input,
                    auth: new Headers(init.headers).get('authorization'),
                })
                return new Response('{}')
            }) as typeof fetch,
        })
        expect(evide.isSandbox).toBe(true)
        expect(evide.baseURL).toBe('http://localhost:9000')
        await evide.organization.get()
        expect(seen).toEqual([
            {
                url: 'http://localhost:9000/api/v1/org',
                auth: 'Bearer ak_test_from_env',
            },
        ])
    })

    it('prefers options to the environment; refuses no key at all', () => {
        vi.stubEnv('EVIDE_API_KEY', 'ak_test_env')
        expect(new Evide({ apiKey: 'ak_live_opt' }).isSandbox).toBe(false)
        vi.stubEnv('EVIDE_API_KEY', '')
        expect(() => new Evide()).toThrow(
            'evide: no API key (pass apiKey or set EVIDE_API_KEY)'
        )
    })

    it('defaults to the production API', () => {
        vi.stubEnv('EVIDE_BASE_URL', '')
        expect(new Evide({ apiKey: 'ak_x' }).baseURL).toBe(DEFAULT_BASE_URL)
        expect(DEFAULT_BASE_URL).toBe('https://api.evide.cz')
    })

    it('validates the base URL', () => {
        for (const bad of ['api.evide.cz', 'ftp://evide.test', '']) {
            expect(() => new Evide({ apiKey: 'ak_x', baseURL: bad })).toThrow(
                /invalid base URL/
            )
        }
        for (const local of [
            'http://localhost',
            'http://127.0.0.1:8080',
            'http://[::1]:8080',
        ]) {
            expect(new Evide({ apiKey: 'ak_x', baseURL: local }).baseURL).toBe(
                local
            )
        }
        expect(
            new Evide({ apiKey: 'ak_x', baseURL: 'https://api.evide.cz//' })
                .baseURL
        ).toBe('https://api.evide.cz')
    })

    it('needs a fetch', () => {
        vi.stubGlobal('fetch', undefined)
        expect(() => new Evide({ apiKey: 'ak_x' })).toThrow(/no fetch/)
    })

    it('prints what it is, never the key', () => {
        const evide = new Evide({ apiKey: 'ak_test_secret' })
        expect(inspect(evide)).toBe('Evide(https://api.evide.cz, sandbox)')
        expect(evide.toJSON()).toEqual({
            baseURL: 'https://api.evide.cz',
            isSandbox: true,
        })
        expect(inspect(new Evide({ apiKey: 'ak_live' }))).toBe(
            'Evide(https://api.evide.cz)'
        )
    })

    it('sends a raw path with or without its leading slash', async () => {
        const seen: { url: string; key: string | null; method: string }[] = []
        const evide = new Evide({
            apiKey: 'ak_x',
            baseURL: 'http://localhost:1',
            fetch: (async (input: string, init: RequestInit) => {
                seen.push({
                    url: input,
                    method: String(init.method),
                    key: new Headers(init.headers).get('idempotency-key'),
                })
                return new Response('{}')
            }) as typeof fetch,
        })
        await evide.request({ method: 'PATCH', path: 'webhooks/endpoints/1' })
        await evide.request({
            method: 'DELETE',
            path: '/webhooks/endpoints/1',
            idempotencyKey: 'mine',
        })
        await evide.request({ method: 'PUT', path: '/x' })
        expect(seen[0]).toMatchObject({
            url: 'http://localhost:1/api/v1/webhooks/endpoints/1',
            method: 'PATCH',
        })
        expect(seen[0]!.key).toMatch(/^[0-9a-f-]{36}$/)
        expect(seen[1]!.key).toBe('mine')
        expect(seen[2]!.key).toBeNull()
    })
})
