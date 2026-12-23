// scripts/check-file-size.mjs — fails when a code or style file in src/ (or a folder given
// as an argument) has more than 900 lines. Split it by job, not into arbitrary parts.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const LIMIT = 900
const EXCEPTIONS = new Set([
    'index.ts',             // the list of delegators
    'core/sample-data.ts'   // data
])

const root = process.argv[2] ?? 'src'
const files = readdirSync(root, { recursive: true })
    .map(name => name.replaceAll('\\', '/'))
    .filter(name => /\.(ts|css)$/.test(name) && !EXCEPTIONS.has(name))
if (!files.length) throw new Error(`No code in ${root}`)

const tooLong = files
    .map(name => ({ name, lines: readFileSync(join(root, name), 'utf8').trimEnd().split('\n').length }))
    .filter(({ lines }) => lines > LIMIT)
    .sort((a, b) => b.lines - a.lines)

if (tooLong.length) {
    console.error(`Longer than ${LIMIT} lines:\n${tooLong.map(({ name, lines }) => `${join(root, name)}: ${lines}`).join('\n')}`)
    process.exit(1)
}
console.log(`${files.length} files, none longer than ${LIMIT} lines.`)
