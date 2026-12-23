// scripts/check-safety.mjs — external link schemes, watchlist tags on load, IBKR fee sign (Vite SSR, no network).
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const load = (path) => server.ssrLoadModule(path)
const tests = []
const test = (name, fn) => tests.push({ name, fn })

test('external links: only absolute http(s) URLs pass', async () => {
    const { safeExternalUrl } = await load('/src/utils/dom.ts')
    assert.equal(safeExternalUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1')
    assert.equal(safeExternalUrl('http://example.com'), 'http://example.com/')
    assert.equal(safeExternalUrl('javascript:alert(1)'), null)
    assert.equal(safeExternalUrl(' JavaScript:alert(1)'), null)
    assert.equal(safeExternalUrl('data:text/html,<b>x</b>'), null)
    assert.equal(safeExternalUrl('/relative/path'), null)
    assert.equal(safeExternalUrl(''), null)
    assert.equal(safeExternalUrl(null), null)
})

test('watchlist entries keep their tags when a database is loaded; bad watch prices are dropped', async () => {
    const { normalizeWatchlist } = await load('/src/core/migration.ts')
    const [entry, other] = normalizeWatchlist([
        { ticker: 'msft', rating: 4, notes: 'n', addedDate: '2026-09-01', tags: [' core ', '', 7, 'wheel'], targetPrice: 400, targetDirection: 'down' },
        { ticker: 'aapl', rating: 9, notes: 1, addedDate: '2026-09-02', targetPrice: -5 }
    ])
    assert.deepEqual(entry.tags, ['core', 'wheel'])
    assert.equal(entry.targetPrice, 400)
    assert.equal('tags' in other, false)
    assert.equal(other.targetPrice, null)
    assert.equal(other.rating, null)
})

test('IBKR fills: a negative "Fees:" line is still a cost', async () => {
    const { parsePastedLegs } = await load('/src/trades/leg-paste.ts')
    const text = ['AAPL Oct16\'26 200 Put', 'Sold 2 @ 1.25', '09/15/2026, 10:31:02 AM', 'Fees: -1.34'].join('\n')
    const result = parsePastedLegs(text, new Date('2026-09-20T12:00:00Z'))
    assert.equal(result.legs.length, 1, JSON.stringify(result))
    assert.equal(result.legs[0].fees, 1.34)
    assert.equal(result.legs[0].orderType, 'STO')
})

// ── run ──────────────────────────────────────────────────────────────────────

let failed = 0
try {
    for (const { name, fn } of tests) {
        try { await fn(); console.log(`  ✓ ${name}`) } catch (error) { failed++; console.error(`  ✗ ${name}\n    ${error?.stack || error}`) }
    }
} finally {
    await server.close()
}
if (failed) { console.error(`\n${failed} of ${tests.length} check(s) failed.`); process.exit(1) }
console.log(`\nAll ${tests.length} checks passed.`)
