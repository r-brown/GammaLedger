// Profit by period goes by the day each amount was realized, for the MCP context, the AI Coach
// and the Ticker P&L table alike. Today is 2026-12-22. Expected values are worked out by hand.
import { describe, expect, it } from 'vitest'
import { gatherCoachContext, type CoachHost } from '../../src/ai/coach-context'
import { scopeRealizedToRange } from '../../src/ui/tables/ticker-pl-range'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const book = (trades: Record<string, unknown>[]) => {
    const context = createContext({ quotes: { HELD: 50 } })
    const stats = context.stats(trades)
    const coach = JSON.parse(gatherCoachContext.call(context as unknown as CoachHost))
    return { context, stats, coach, mcp: context.buildMCPContext().portfolio.pl }
}

const trades = () => [
    // Shares still held: 24 of dividends this month.
    trade('Long Stock', [shares('BTO', 50, 100, '2026-01-05')], { ticker: 'HELD', dividends: [{ date: '2026-12-10', amount: 24 }] }),
    // Sold this month for 100 more; its dividend of 30 was paid in March.
    trade('Long Stock', [shares('BTO', 50, 100, '2026-01-05'), shares('STC', 51, 100, '2026-12-15')], { ticker: 'SOLD', dividends: [{ date: '2026-03-10', amount: 30 }] }),
    // Two calls that expired in October and November, 200 and 150; the shares were sold at cost in December.
    trade('Covered Call', [
        shares('BTO', 40, 100, '2026-09-21'), leg('STO', 'CALL', 45, 2, 1, '2026-10-16', '2026-09-21'),
        leg('STO', 'CALL', 45, 1.5, 1, '2026-11-20', '2026-10-19'), shares('STC', 40, 100, '2026-12-18')
    ], { ticker: 'CALLS' })
]

describe('profit by period', () => {
    it('counts each amount in the period it was realized in', () => {
        const { mcp, coach } = book(trades())
        // December: 24 + 100. 30 days from November 23: the same. 90 days: + 200 + 150. The year: + 30.
        expect(mcp).toMatchObject({ mtd: 124, last7d: 0, last30d: 124, last90d: 474, ytd: 504, last1y: 504 })
        expect(coach.book.pl).toEqual({ mtd: 124, d30: 124, d90: 474, ytd: 504, y1: 504 })
    })

    it('gives the Coach months that agree with its month and year to date', () => {
        const { coach, stats } = book(trades())
        const months = Object.fromEntries(coach.monthly.map(({ m, pl, n }: { m: string; pl: number; n: number }) => [m, [pl, n]]))
        // n counts the trades closed in the month.
        expect(months).toMatchObject({ '2026-03': [30, 0], '2026-10': [200, 0], '2026-11': [150, 0], '2026-12': [124, 2] })
        expect(coach.monthly.reduce((sum: number, { pl }: { pl: number }) => sum + pl, 0)).toBeCloseTo(stats.realizedPL, 6)
    })

    it('puts a dividend without a date in the period of its trade, in both columns of the ticker table', () => {
        // Sold in November for 100 more; the dividend of 5 goes with the sale.
        const { context, stats } = book([
            trade('Long Stock', [shares('BTO', 50, 100, '2026-10-05'), shares('STC', 51, 100, '2026-11-09')], { dividends: [{ amount: 5 }] })
        ])
        const during = (start: Date, end: Date) => scopeRealizedToRange.call(
            { ...context, trades: context.trades, cumulativePLRange: 'MTD', getCumulativePLRangeWindow: () => ({ start, end }) } as never, stats.tickerPL
        ).map(({ dividends, realizedPL }) => [dividends, realizedPL])
        expect(during(new Date(2026, 10, 1), new Date(2026, 10, 30))).toEqual([[5, 105]])
        expect(during(new Date(2026, 11, 1), new Date(2026, 11, 31))).toEqual([[0, 0]])
    })
})
