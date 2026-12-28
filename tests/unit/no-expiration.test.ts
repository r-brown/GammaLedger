// Shares never expire: they have no days to expiration, which is not the same as expiring today.
import { describe, expect, it } from 'vitest'
import { buildCoachContext } from '../../src/ai/coach-context'
import { computeAttentionByTrade } from '../../src/ui/attention'
import { createContext, type TestContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

function portfolio(): { context: TestContext; stats: Record<string, never> } {
    const context = createContext()
    const stats = context.stats([
        trade('Short Stock', [shares('STO' as never, 50, 100)], { id: 'shares' }),
        trade('Cash-Secured Put', [leg('STO', 'PUT', 50, 1, 1, '2026-12-22')], { id: 'today' }),
        trade('Cash-Secured Put', [leg('STO', 'PUT', 50, 1, 1, '2027-01-15')], { id: 'later' })
    ])
    context.inferOptionFlavor = () => null
    return { context, stats }
}

describe('positions without an expiration', () => {
    it('have no days to expiration', () => {
        const { context } = portfolio()
        expect(context.trades.map((t: { dte: number | null }) => t.dte)).toEqual([null, 0, 24])
        context.stats([trade('Stock Purchase', [shares('BTO', 50, 100)])])
        expect(context.trades[0].dte).toBeNull()
    })

    it('are not reported as expiring today', () => {
        const { context } = portfolio()
        const found = computeAttentionByTrade.call(context as never, context.trades)
        expect(JSON.stringify(found.get('today'))).toContain('expires today')
        expect(JSON.stringify(found.get('shares') ?? null)).not.toContain('expire')
    })

    it('are in no expiration group sent to MCP clients', () => {
        const { context } = portfolio()
        const sent = context.buildMCPContext()
        expect(JSON.stringify(sent)).toContain('"0-7d":1,"8-30d":1')
        expect(JSON.stringify(sent)).toContain('"expired":0')
    })

    it('are in no expiration group sent to the AI coach', () => {
        const { context, stats } = portfolio()
        const sent = JSON.stringify(buildCoachContext({
            asOf: '2026-12-22', accountSize: null, stats, pl: { mtd: 0, ytd: 0, d30: 0, d90: 0, y1: 0 }, realizedByDate: new Map(), closedTrades: [],
            openTrades: context.trades, heldInventory: [], earnings: new Map(), priceOf: () => null, realizedPL: () => 0, quoteOf: () => null
        } as never))
        expect(sent).toContain('"0-7":1')
        expect(sent).toContain('"22-45":1')
        expect(sent).not.toContain('"expired"')
        expect(sent.match(/"dte":\d+/g)).toEqual(['"dte":0', '"dte":24'])
    })
})
