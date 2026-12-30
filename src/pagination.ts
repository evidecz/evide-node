import { APIPromise, type APIResponse } from './promise.js'

/** How the runtime reads a list answer (x-pagination). */
export interface PaginationMeta {
    /** The query parameter that takes the cursor (`cursor`). */
    readonly cursorParam: string
    /** The query parameter that takes the page size (`limit`). */
    readonly limitParam: string
    /** The answer's field with the next page's cursor (`nextCursor`). */
    readonly nextCursorField: string
    /** The answer's field with the page's items (`documents`, `sales`…). */
    readonly itemsField: string
}

/**
 * One page of a list. Iterate it with `for await` to walk every item from
 * here to the last page.
 */
export class Page<Item, Body = unknown> implements AsyncIterable<Item> {
    /** The page's items. */
    readonly data: Item[]
    /** The next page's cursor; absent on the last page. */
    readonly nextCursor: string | undefined

    /**
     * @internal Made by the list methods.
     *
     * @param body - The page as Evide sent it.
     * @param meta - How to read it.
     * @param fetchPage - Fetches the page after a cursor.
     */
    constructor(
        /** The page as Evide sent it. */
        readonly body: Body,
        meta: PaginationMeta,
        private readonly fetchPage: (
            cursor: string
        ) => Promise<Page<Item, Body>>
    ) {
        const record = body as Record<string, unknown>
        const items = record[meta.itemsField]
        this.data = Array.isArray(items) ? (items as Item[]) : []
        const next = record[meta.nextCursorField]
        this.nextCursor =
            typeof next === 'string' && next !== '' ? next : undefined
    }

    /**
     * Whether there is a page after this one.
     *
     * @returns True unless this is the last page.
     */
    hasNextPage(): boolean {
        return this.nextCursor !== undefined
    }

    /**
     * The next page.
     *
     * @returns The page after this one.
     * @throws `Error` on the last page (check {@link Page.hasNextPage}), or
     *   the call's error.
     */
    getNextPage(): Promise<Page<Item, Body>> {
        if (this.nextCursor === undefined) {
            return Promise.reject(new Error('evide: no next page'))
        }
        return this.fetchPage(this.nextCursor)
    }

    /**
     * Every page from this one to the last, fetched as you iterate.
     *
     * @returns An async iterator of pages.
     */
    async *pages(): AsyncGenerator<Page<Item, Body>> {
        yield this
        let cursor = this.nextCursor
        let next = cursor === undefined ? undefined : await this.getNextPage()
        while (next) {
            yield next
            // A cursor that does not move would loop for ever.
            if (next.nextCursor === undefined || next.nextCursor === cursor) {
                return
            }
            cursor = next.nextCursor
            next = await next.getNextPage()
        }
    }

    /**
     * Every item from this page to the last (`for await`).
     *
     * @returns An async iterator of items.
     */
    async *[Symbol.asyncIterator](): AsyncIterator<Item> {
        for await (const page of this.pages()) {
            yield* page.data
        }
    }
}

/**
 * A list call: await it for the first page, or iterate it with
 * `for await` over every item of every page.
 *
 * ```ts
 * for await (const doc of evide.documents.list({ brand: 'bookitive' })) { … }
 * ```
 */
export class PagePromise<Item, Body = unknown>
    extends APIPromise<Page<Item, Body>>
    implements AsyncIterable<Item>
{
    /**
     * @internal Made by the list methods.
     *
     * @param responsePromise - The first page being fetched.
     */
    constructor(responsePromise: Promise<APIResponse<Page<Item, Body>>>) {
        super(responsePromise)
    }

    /**
     * Every item of every page (`for await`), fetched as you iterate.
     *
     * @returns An async iterator of items.
     */
    async *[Symbol.asyncIterator](): AsyncIterator<Item> {
        const page = await this
        yield* page
    }
}
