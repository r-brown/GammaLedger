// scripts/check-all.mjs — run every check:* npm script, a few at a time.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'

const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const queue = Object.keys(scripts).filter(name => name.startsWith('check:') && name !== 'check:all')
const failed = []

function run(name) {
    return new Promise(resolve => {
        const child = spawn('npm', ['run', '-s', name], { stdio: ['ignore', 'pipe', 'pipe'] })
        let output = ''
        child.stdout.on('data', chunk => { output += chunk })
        child.stderr.on('data', chunk => { output += chunk })
        child.on('error', error => { output += String(error) })
        child.on('close', code => {
            console.log(`${code === 0 ? '✓' : '✗'} ${name}`)
            if (code !== 0) {
                failed.push(name)
                console.error(output)
            }
            resolve()
        })
    })
}

async function worker() {
    for (let name = queue.shift(); name; name = queue.shift()) await run(name)
}

await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, worker))
if (failed.length) {
    console.error(`\nFailed: ${failed.join(', ')}`)
    process.exit(1)
}
