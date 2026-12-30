// Generates src/generated/resources.gen.ts from the product API's OpenAPI
// document: one resource class per x-sdk-group (a dotted group nests:
// "eet.sales" is evide.eet.sales), one method per operation named by
// x-sdk-name, typed with @hey-api/openapi-ts's types (types.gen.ts, made
// first), carrying the operation's x-pagination and x-idempotency for the
// hand-written runtime. Never edit the output: run `pnpm generate`.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const specPath = resolve(
    root,
    '../../backend/docs/openapi/machine_swagger.json'
)
const typesPath = resolve(root, 'src/generated/types.gen.ts')
const outPath = resolve(root, 'src/generated/resources.gen.ts')

const spec = JSON.parse(readFileSync(specPath, 'utf8'))

// Enums are open (STYLE.md): Evide adds values, so every union of two or
// more string literals hey-api emits also takes any other string. A single
// literal (an event's type, a path) stays as it is: it discriminates.
const literal = "'(?:[^'\\\\]|\\\\.)*'"
const union = new RegExp(`${literal}(?: \\| ${literal})+`, 'g')
const opened = '// Enums opened by scripts/generate-resources.mjs.\n'
let types = readFileSync(typesPath, 'utf8')
if (!types.endsWith(opened)) {
    types = types.replace(union, (m) => `${m} | (string & {})`) + opened
    writeFileSync(typesPath, types)
}

// hey-api's type name of an operation (RecordEetSale for recordEETSale):
// found in types.gen.ts by its Data type, case-insensitively.
const dataTypes = new Map()
for (const m of types.matchAll(/^export type (\w+)Data = \{/gm)) {
    dataTypes.set(m[1].toLowerCase(), m[1])
}
const typeName = (operationId) => {
    const name = dataTypes.get(operationId.toLowerCase())
    if (!name) throw new Error(`no ${operationId}Data in types.gen.ts`)
    return name
}

const methods = ['get', 'post', 'put', 'patch', 'delete']
const fail = (msg) => {
    throw new Error(msg)
}
const ident = /^[a-z][A-Za-z0-9]*$/

const operations = []
for (const [path, item] of Object.entries(spec.paths)) {
    for (const method of methods) {
        const op = item[method]
        if (!op) continue
        const id = op.operationId ?? fail(`${method} ${path}: no operationId`)
        const group = op['x-sdk-group'] ?? fail(`${id}: no x-sdk-group`)
        const name = op['x-sdk-name'] ?? fail(`${id}: no x-sdk-name`)
        for (const part of [...group.split('.'), name]) {
            if (!ident.test(part))
                fail(`${id}: "${part}" is not a lowerCamelCase identifier`)
        }
        const params = [...(item.parameters ?? []), ...(op.parameters ?? [])]
        const pathParams = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1])
        const paramDocs = Object.fromEntries(
            params
                .filter((p) => p.in === 'path')
                .map((p) => [p.name, p.description ?? ''])
        )
        const query = params.filter((p) => p.in === 'query')
        // Plain-string filters with documented values (x-known-values):
        // typed as those values, open.
        const known = query
            .filter((p) => Array.isArray(p['x-known-values']))
            .map((p) => ({
                name: p.name,
                values: [...new Set(p['x-known-values'])],
            }))
        const ok = Object.entries(op.responses ?? {}).filter(([s]) =>
            s.startsWith('2')
        )
        const content = ok.flatMap(([, r]) => Object.keys(r.content ?? {}))
        const response =
            content.length === 0
                ? 'void'
                : content.some((c) => c.includes('json'))
                  ? 'json'
                  : 'blob'
        const idem = op['x-idempotency'] ?? null
        operations.push({
            id,
            group,
            name,
            method: method.toUpperCase(),
            path,
            pathParams,
            paramDocs,
            hasQuery: query.length > 0,
            known,
            queryRequired: query.some((p) => p.required),
            hasBody: !!op.requestBody,
            bodyRequired: !!op.requestBody?.required,
            response,
            pagination: op['x-pagination'] ?? null,
            idempotency: idem && {
                kind: idem.kind,
                ...(idem.header ? { header: idem.header } : {}),
                ...(idem.bodyKey ? { bodyKey: idem.bodyKey } : {}),
            },
            summary: op.summary ?? '',
            description: op.description ?? '',
            scopes: op['x-scopes'] ?? [],
            deprecated: !!op.deprecated,
            type: typeName(id),
        })
    }
}
operations.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

// The group tree: { ops: [], children: Map }.
const tree = { ops: [], children: new Map() }
for (const op of operations) {
    let node = tree
    for (const part of op.group.split('.')) {
        if (!node.children.has(part))
            node.children.set(part, { ops: [], children: new Map() })
        node = node.children.get(part)
    }
    if (node.ops.some((o) => o.name === op.name))
        fail(`${op.group}.${op.name} twice`)
    if (node.children.has(op.name))
        fail(`${op.group}.${op.name} is a group too`)
    node.ops.push(op)
}

const pascal = (s) => s[0].toUpperCase() + s.slice(1)
const className = (parts) => parts.map(pascal).join('') + 'Resource'
const comment = (lines, indent) => {
    const body = lines
        .flatMap((l) => l.split('\n'))
        .map((l) => l.replace(/\*\//g, '*\\/'))
    return [
        `${indent}/**`,
        ...body.map((l) => (l ? `${indent} * ${l}` : `${indent} *`)),
        `${indent} */`,
    ].join('\n')
}

const out = []
out.push('// This file is generated by scripts/generate-resources.mjs from the')
out.push("// product API's OpenAPI document. Do not edit: run `pnpm generate`.")
out.push('')
out.push(
    "import type { APIPromise, OperationMeta, PagePromise, RequestOptions, Transport } from '../core.js'"
)
const imported = new Set()
for (const op of operations) {
    imported.add(`${op.type}Data`)
    imported.add(`${op.type}Response`)
}
out.push(
    `import type {\n${[...imported]
        .sort()
        .map((t) => `    ${t},`)
        .join('\n')}\n} from './types.gen.js'`
)
out.push('')
out.push('/** The operationIds of the product API. */')
out.push(
    `export type OperationId =\n${operations.map((op) => `    | '${op.id}'`).join('\n')}`
)
out.push('')
out.push(
    '/**',
    ' * Every operation of the product API, as the runtime needs it: method,',
    " * path, pagination and idempotency, by operationId (the reference's).",
    ' */'
)
out.push(
    'export const operations: { readonly [K in OperationId]: OperationMeta } = {'
)
for (const op of operations) {
    const meta = {
        id: op.id,
        method: op.method,
        path: op.path,
        pathParams: op.pathParams,
        input: op.hasBody ? 'body' : op.hasQuery ? 'query' : 'none',
        response: op.response,
        pagination: op.pagination && {
            cursorParam: op.pagination.cursorParam,
            limitParam: op.pagination.limitParam,
            nextCursorField: op.pagination.nextCursorField,
            itemsField: op.pagination.itemsField,
        },
        idempotency: op.idempotency,
    }
    out.push(`    ${op.id}: ${JSON.stringify(meta)},`)
}
out.push('}')
out.push('')
out.push(
    '/**',
    ' * Where each operation lives on the client: its group path and method',
    " * name (`recordEETSale` is `['eet.sales', 'record']`: `evide.eet.sales.record`).",
    ' */'
)
out.push(
    'export const operationMethods: { readonly [K in OperationId]: readonly [group: string, method: string] } = {'
)
for (const op of operations)
    out.push(
        `    ${op.id}: [${JSON.stringify(op.group)}, ${JSON.stringify(op.name)}],`
    )
out.push('}')
out.push('')

for (const op of operations) {
    if (!op.known.length) continue
    const names = op.known.map((k) => `'${k.name}'`).join(' | ')
    const members = op.known
        .map(
            (k) =>
                `    ${k.name}?: ${k.values.map((v) => `'${v}'`).join(' | ')} | (string & {})`
        )
        .join('\n')
    out.push(
        `/** The query of ${op.id}, its filters typed by their known values (open). */`
    )
    out.push(
        `export type ${op.type}Query = Omit<NonNullable<${op.type}Data['query']>, ${names}> & {\n${members}\n}`
    )
    out.push('')
}

const emitClass = (parts, node) => {
    for (const [child, sub] of node.children) emitClass([...parts, child], sub)
    if (parts.length === 0) return
    out.push(comment([`The ${parts.join('.')} operations.`], ''))
    out.push(`export class ${className(parts)} {`)
    const ctorDoc = comment(
        [
            '@internal Built by the client (`new Evide()`); not for direct use.',
            '',
            "@param transport - The client's transport.",
        ],
        '    '
    )
    if (node.children.size === 0) {
        out.push(
            '    readonly #transport: Transport',
            '',
            ctorDoc,
            '    constructor(transport: Transport) {',
            '        this.#transport = transport',
            '    }'
        )
    } else {
        for (const [child] of node.children) {
            out.push(
                comment(
                    [`The ${[...parts, child].join('.')} operations.`],
                    '    '
                )
            )
            out.push(`    readonly ${child}: ${className([...parts, child])}`)
        }
        out.push('')
        out.push('    readonly #transport: Transport', '')
        out.push(ctorDoc)
        out.push('    constructor(transport: Transport) {')
        out.push('        this.#transport = transport')
        for (const [child] of node.children) {
            out.push(
                `        this.${child} = new ${className([...parts, child])}(transport)`
            )
        }
        out.push('    }')
    }
    for (const op of node.ops) {
        const args = op.pathParams.map((p) => `${p}: string`)
        let input = '{}'
        const pathObj = op.pathParams.length
            ? `path: { ${op.pathParams.join(', ')} }`
            : ''
        if (op.hasBody) {
            args.push(
                `body${op.bodyRequired ? '' : '?'}: ${op.type}Data['body']`
            )
            input = `{ ${[pathObj, 'body'].filter(Boolean).join(', ')} }`
        } else if (op.hasQuery) {
            args.push(
                `query${op.queryRequired ? '' : '?'}: ${op.type}Data['query']`
            )
            input = `{ ${[pathObj, 'query'].filter(Boolean).join(', ')} }`
        } else if (pathObj) {
            input = `{ ${pathObj} }`
        }
        args.push('options?: RequestOptions')
        const doc = [`${op.summary || op.id}`]
        if (op.description && op.description !== op.summary)
            doc.push('', op.description)
        doc.push(
            '',
            `\`${op.method} ${op.path}\` (operationId \`${op.id}\`)` +
                (op.scopes.length
                    ? `, scope ${op.scopes.map((s) => `\`${s}\``).join(' or ')}.`
                    : '.')
        )
        if (op.pagination)
            doc.push(
                '',
                'Await it for one page, or iterate it with `for await` over every item of every page.'
            )
        if (op.idempotency?.kind === 'header')
            doc.push(
                '',
                'Sends an `Idempotency-Key` (made up per call unless `options.idempotencyKey`), the same on every retry.'
            )
        if (op.idempotency?.kind === 'body-or-header')
            doc.push(
                '',
                `Without \`${op.idempotency.bodyKey}\` in the body, sends an \`Idempotency-Key\` (made up per call unless \`options.idempotencyKey\`).`
            )
        if (op.idempotency?.kind === 'body')
            doc.push(
                '',
                `Idempotent by \`${op.idempotency.bodyKey}\`: a repeat answers the first result (\`withResponse()\`: \`created\` false).`
            )
        doc.push('')
        for (const p of op.pathParams) {
            const d = op.paramDocs[p]
            doc.push(
                `@param ${p} - ${d ? d.replace(/\.?$/, '.') : `The \`${p}\` path parameter.`}`
            )
        }
        if (op.hasBody) doc.push('@param body - The request body.')
        else if (op.hasQuery)
            doc.push(
                `@param query - The query${op.pagination ? ' (filters; the cursor is handled for you when iterating)' : ''}.`
            )
        doc.push(
            '@param options - Per-call options: timeout, retries, signal, headers, Idempotency-Key.'
        )
        doc.push(
            op.pagination
                ? '@returns The first page; iterate it with `for await` for every item of every page.'
                : op.response === 'void'
                  ? '@returns Nothing once Evide accepted it (await it); `withResponse()` for the status and request id.'
                  : op.response === 'blob'
                    ? '@returns The file as a `Blob`; `withResponse()` for the status, headers and request id.'
                    : '@returns The decoded answer; `withResponse()` for the status, headers and request id.'
        )
        doc.push(
            '@throws {@link EvideError} Evide answered with a problem (branch on `code`); {@link EvideConnectionError} or {@link EvideTimeoutError} when no answer came (after the retries).'
        )
        if (op.deprecated) doc.push('', '@deprecated')
        out.push('')
        out.push(comment(doc, '    '))
        if (op.pagination) {
            const item = `${op.type}Response[${JSON.stringify(op.pagination.itemsField)}][number]`
            out.push(
                `    ${op.name}(${args.join(', ')}): PagePromise<${item}, ${op.type}Response> {`
            )
            out.push(
                `        return this.#transport.list(operations.${op.id}, ${input}, options)`
            )
        } else {
            out.push(
                `    ${op.name}(${args.join(', ')}): APIPromise<${op.type}Response> {`
            )
            out.push(
                `        return this.#transport.call(operations.${op.id}, ${input}, options)`
            )
        }
        out.push('    }')
    }
    out.push('')
    out.push(
        comment(
            ['@internal What `console.log` prints: never the API key.'],
            '    '
        )
    )
    out.push("    [Symbol.for('nodejs.util.inspect.custom')](): string {")
    out.push(`        return '${className(parts)}'`)
    out.push('    }')
    out.push('')
    out.push(
        comment(
            [
                'Serializes to `{}`: the transport, and the API key in it, stay private.',
                '',
                '@returns An empty object.',
            ],
            '    '
        )
    )
    out.push('    toJSON(): Record<string, never> {')
    out.push('        return {}')
    out.push('    }')
    out.push('}')
    out.push('')
}
emitClass([], tree)

out.push(
    '/**',
    ' * The resource groups of the product API (x-sdk-group): the methods of',
    ' * {@link Evide}, grouped as the API reference groups them.',
    ' */'
)
out.push('export class Resources {')
for (const [child] of tree.children) {
    out.push(comment([`The ${child} operations.`], '    '))
    out.push(`    readonly ${child}: ${className([child])}`)
}
out.push('')
out.push(
    comment(
        [
            '@internal Built by the client (`new Evide()`); not for direct use.',
            '',
            "@param transport - The client's transport.",
        ],
        '    '
    )
)
out.push('    constructor(transport: Transport) {')
for (const [child] of tree.children)
    out.push(`        this.${child} = new ${className([child])}(transport)`)
out.push('    }')
out.push('}')
out.push('')

writeFileSync(outPath, out.join('\n'))

// The resource classes as types (the client's `evide.eet` is an
// EetResource): exported by the package for annotations, never built by
// hand.
const classes = []
const collect = (parts, node) => {
    for (const [child, sub] of node.children) {
        classes.push(className([...parts, child]))
        collect([...parts, child], sub)
    }
}
collect([], tree)
writeFileSync(
    resolve(root, 'src/generated/resource-types.gen.ts'),
    [
        '// This file is generated by scripts/generate-resources.mjs. Do not edit.',
        '',
        `export type {\n${[...classes, 'Resources']
            .sort()
            .map((c) => `    ${c},`)
            .join('\n')}\n} from './resources.gen.js'`,
        '',
    ].join('\n')
)
console.log(
    `resources.gen.ts: ${operations.length} operations in ${tree.children.size} groups`
)
