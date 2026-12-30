import { describe, expect, it } from 'vitest'

import { fake, json, problem } from './helpers.js'

const pages: Record<string, unknown> = {
    '': { sales: [{ id: '5' }, { id: '4' }], nextCursor: 'c1' },
    c1: { sales: [{ id: '3' }, { id: '2' }], nextCursor: 'c2' },
    c2: { sales: [{ id: '1' }] },
}

function server() {
    return fake((req) => {
        expect(req.url.searchParams.get('register')).toBe('P1')
        return json(pages[req.url.searchParams.get('cursor') ?? ''])
    })
}

describe('pagination', () => {
    it('awaits one page', async () => {
        const { api, seen } = server()
        const page = await api.eet.sales.list({ register: 'P1', limit: 2 })
        expect(page.data.map((s) => s.id)).toEqual(['5', '4'])
        expect(page.nextCursor).toBe('c1')
        expect(page.hasNextPage()).toBe(true)
        expect(page.body.nextCursor).toBe('c1')
        const next = await page.getNextPage()
        expect(next.data.map((s) => s.id)).toEqual(['3', '2'])
        expect(seen[1]!.url.searchParams.get('limit')).toBe('2')
    })

    it('iterates every item of every page', async () => {
        const { api, seen } = server()
        const ids: string[] = []
        for await (const sale of api.eet.sales.list({
            register: 'P1',
            limit: 2,
        })) {
            ids.push(sale.id)
        }
        expect(ids).toEqual(['5', '4', '3', '2', '1'])
        expect(seen).toHaveLength(3)
    })

    it('stops fetching when the loop breaks', async () => {
        const { api, seen } = server()
        for await (const sale of api.eet.sales.list({ register: 'P1' })) {
            if (sale.id === '4') break
        }
        expect(seen).toHaveLength(1)
    })

    it('walks pages', async () => {
        const { api } = server()
        const page = await api.eet.sales.list({ register: 'P1' })
        const sizes: number[] = []
        for await (const p of page.pages()) sizes.push(p.data.length)
        expect(sizes).toEqual([2, 2, 1])
    })
})

describe('pagination edges', () => {
    it('reads an empty page and a missing items field as no items', async () => {
        for (const body of [{ sales: [] }, {}, { sales: null }]) {
            const { api, seen } = fake(() => json(body))
            const items: unknown[] = []
            for await (const s of api.eet.sales.list()) items.push(s)
            expect(items).toEqual([])
            expect(seen).toHaveLength(1)
            const page = await api.eet.sales.list()
            expect(page.hasNextPage()).toBe(false)
        }
    })

    it('treats an empty cursor as the last page', async () => {
        const { api } = fake(() =>
            json({ sales: [{ id: '1' }], nextCursor: '' })
        )
        const page = await api.eet.sales.list()
        expect(page.nextCursor).toBeUndefined()
        await expect(page.getNextPage()).rejects.toThrow('evide: no next page')
    })

    it('stops on a cursor that does not move', async () => {
        const { api, seen } = fake(() =>
            json({ sales: [{ id: '1' }], nextCursor: 'same' })
        )
        const ids: string[] = []
        for await (const s of api.eet.sales.list()) ids.push(s.id)
        expect(ids).toEqual(['1', '1'])
        expect(seen).toHaveLength(2)
    })

    it('throws the error of a later page', async () => {
        const { api } = fake((req) =>
            req.url.searchParams.get('cursor')
                ? problem(404, 'NOT_FOUND')
                : json({ sales: [{ id: '1' }], nextCursor: 'c1' })
        )
        const ids: string[] = []
        await expect(
            (async () => {
                for await (const s of api.eet.sales.list()) ids.push(s.id)
            })()
        ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' })
        expect(ids).toEqual(['1'])
    })
})
