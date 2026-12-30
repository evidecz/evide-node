// After `typedoc`: members inherited from TypeScript's own lib (Error's
// message, stack…) get a "Defined in" link into node_modules, which has no
// page on GitHub. Keep the text, drop the link.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('../docs-site/', import.meta.url).pathname
const link = /<a href="[^"]*\/node_modules\/[^"]*"[^>]*>([^<]*)<\/a>/g

let changed = 0
const walk = (dir) => {
    for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.html')) {
            const html = readFileSync(path, 'utf8')
            const out = html.replace(link, '$1')
            if (out !== html) {
                writeFileSync(path, out)
                changed++
            }
        }
    }
}
walk(root)
console.log(`docs: unlinked node_modules sources in ${changed} page(s)`)
