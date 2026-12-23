// scripts/check-no-any.mjs — fails when code in src/ (or a folder given as an
// argument) uses the `any` type. Use a real type, or `unknown` plus a check.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSync } from 'vite'

const root = process.argv[2] ?? 'src'
const found = []

function visit(node, onAny) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'TSAnyKeyword') onAny(node)
    for (const child of Object.values(node)) visit(child, onAny)
}

const files = readdirSync(root, { recursive: true }).filter(name => name.endsWith('.ts'))
if (!files.length) throw new Error(`No TypeScript files in ${root}`)

for (const name of files) {
    const path = join(root, name)
    const source = readFileSync(path, 'utf8')
    const { program, errors } = parseSync(path, source)
    if (errors.length) throw new Error(`${path}: ${errors[0].message}`)
    visit(program, node => found.push(`${path}:${source.slice(0, node.start).split('\n').length}`))
}

if (found.length) {
    console.error(`\`any\` found in ${found.length} place(s):\n${found.join('\n')}`)
    process.exit(1)
}
console.log(`No \`any\` in ${files.length} files.`)
