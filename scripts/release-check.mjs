// Before a release (.github/workflows/release.yml): the version in
// package.json, the runtime VERSION, the CHANGELOG and the tag agree, and
// npm does not have that version yet (a republish would fail late, after
// the checks). Without a tag (a dry run from a branch) the tag check is
// skipped.
//
// REF_TYPE=tag REF_NAME=v0.2.0 node scripts/release-check.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const read = (path) =>
    readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json'))
const version = pkg.version
const problems = []

const runtime = /VERSION = '([^']+)'/.exec(read('src/version.ts'))?.[1]
if (runtime !== version) {
    problems.push(`src/version.ts says ${runtime}, package.json ${version}`)
}
if (
    !new RegExp(`^## ${version.replace(/\./g, '\\.')}\\b`, 'm').test(
        read('CHANGELOG.md')
    )
) {
    problems.push(`CHANGELOG.md has no "## ${version}" entry`)
}
if (process.env.REF_TYPE === 'tag') {
    const want = `v${version}`
    if (process.env.REF_NAME !== want) {
        problems.push(
            `the tag is ${process.env.REF_NAME}, package.json wants ${want}`
        )
    }
}

let published = ''
try {
    published = execFileSync(
        'npm',
        ['view', `${pkg.name}@${version}`, 'version'],
        {
            stdio: ['ignore', 'pipe', 'ignore'],
        }
    )
        .toString()
        .trim()
} catch {
    // npm view fails for a package or version npm does not have: fine.
}
if (published === version) {
    problems.push(`${pkg.name}@${version} is on npm already: bump the version`)
}

if (problems.length) {
    for (const p of problems) console.error(`release-check: ${p}`)
    process.exit(1)
}
console.log(`release-check: ${pkg.name}@${version} is ready`)
