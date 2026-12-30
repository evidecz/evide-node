/** An answer with its HTTP details. */
export interface APIResponse<T> {
    /** The decoded body. */
    data: T
    /** The HTTP status (200, 201, 204…). */
    status: number
    /** The answer's headers. */
    headers: Headers
    /** The answer's `X-Request-Id`. */
    requestId: string | undefined
    /**
     * 201: this call made the resource; false when a business key or an
     * `Idempotency-Key` gave back the first result (200).
     */
    created: boolean
    /** `Idempotent-Replayed: true`: the stored answer to an `Idempotency-Key`. */
    replayed: boolean
}

/**
 * The result of a call: await it for the data, or call
 * {@link APIPromise.withResponse} for the status, headers and request id.
 */
export class APIPromise<T> implements PromiseLike<T> {
    private dataPromise: Promise<T> | undefined

    /**
     * @internal Made by the client's methods.
     *
     * @param responsePromise - The answer being fetched.
     */
    constructor(private readonly responsePromise: Promise<APIResponse<T>>) {}

    /**
     * The data with the answer's details.
     *
     * @example
     * ```ts
     * const { data, created, replayed, requestId } = await evide.eet.sales
     *     .record(sale)
     *     .withResponse()
     * ```
     *
     * @returns The decoded body, status, headers, request id, and whether
     *   this call created the resource or got a stored answer back.
     */
    withResponse(): Promise<APIResponse<T>> {
        return this.responsePromise
    }

    private data(): Promise<T> {
        this.dataPromise ??= this.responsePromise.then((r) => r.data)
        return this.dataPromise
    }

    /**
     * Awaits the data (what `await` does).
     *
     * @param onfulfilled - Called with the decoded body.
     * @param onrejected - Called with the error ({@link EvideError}, or a
     *   connection error).
     * @returns A promise of what the callback returns.
     */
    then<R1 = T, R2 = never>(
        onfulfilled?: ((value: T) => R1 | PromiseLike<R1>) | null,
        onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null
    ): Promise<R1 | R2> {
        return this.data().then(onfulfilled, onrejected)
    }

    /**
     * Handles the error of the call.
     *
     * @param onrejected - Called with the error ({@link EvideError}, or a
     *   connection error).
     * @returns A promise of the data or of what the callback returns.
     */
    catch<R = never>(
        onrejected?: ((reason: unknown) => R | PromiseLike<R>) | null
    ): Promise<T | R> {
        return this.data().catch(onrejected)
    }

    /**
     * Runs a callback once the call settles.
     *
     * @param onfinally - Called on success and on error.
     * @returns A promise of the data.
     */
    finally(onfinally?: (() => void) | null): Promise<T> {
        return this.data().finally(onfinally)
    }

    /** @internal `[object APIPromise]`. */
    get [Symbol.toStringTag](): string {
        return 'APIPromise'
    }
}
