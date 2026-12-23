import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { computeRealizedByDate } from '@ui/charts/performance-trend'
import { scopeRealizedToRange } from '@ui/tables/ticker-pl-range'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const { trades } = JSON.parse(readFileSync(new URL('./fixtures/tc05-pmcc-rolling-realization.json', import.meta.url), 'utf8'))

// Worked out by hand in fixtures/tc05-pmcc-rolling-realization.expected.md
describe('realized P&L of trades that are still open', () => {
    const context = createContext({ now: '2026-06-15T15:00:00Z' })
    const realized = (id: string) =>
        context.summarizeLegRealization(context.enrichTradeData(trades.find((entry: { id: string }) => entry.id === id)))
    const byDate = (summary: { realizedByDate: Map<string, number> }) =>
        [...summary.realizedByDate].map(([date, amount]) => [date, Math.round(amount * 100) / 100])

    test('PMCC: one expired and one bought-back short call', () => {
        const summary = realized('TRD-TC5P')
        expect(summary.realizedCashFlow).toBeCloseTo(238.05, 2)
        expect(summary.hasOpenGroups).toBe(true)
        expect(byDate(summary)).toEqual([['2026-02-20', 149.35], ['2026-03-10', 88.7]])
    })

    test('rolled put: the closed cycle is realized, the new put is not', () => {
        const summary = realized('TRD-TC5R')
        expect(summary.realizedCashFlow).toBeCloseTo(-71.3, 2)
        expect(byDate(summary)).toEqual([['2026-04-10', -71.3]])
    })
})

const days = (map: Map<string, number>) => Object.fromEntries([...map].map(([date, amount]) => [date, Math.round(amount * 100) / 100]))
const sum = (map: Map<string, number>) => [...map.values()].reduce((total, amount) => total + amount, 0)

// Ten puts sold at 3.00, five bought back at 1.00: (3 - 1) * 5 * 100 = 1000 realized, 5 * 300 pending.
const partialPut = () => trade('Cash-Secured Put', [
    leg('STO', 'PUT', 100, 3, 10), leg('BTC', 'PUT', 100, 1, 5, '2027-02-19', '2026-12-10')
])
// Put 100 assigned (+200), a call bought back (300 - 100), half the shares sold at 110 (+1000), a call still open.
const wheel = () => trade('Wheel', [
    leg('STO', 'PUT', 100, 1, 2, '2026-11-20', '2026-11-02'),
    shares('BTO', 100, 200, '2026-11-20', { isAssignment: true }),
    leg('STO', 'CALL', 105, 3, 1, '2026-12-18', '2026-11-23'), leg('BTC', 'CALL', 105, 1, 1, '2026-12-18', '2026-12-03'),
    shares('STC', 110, 100, '2026-12-10'),
    leg('STO', 'CALL', 115, 2, 1, '2027-02-19', '2026-12-14')
])
// Bought and sold: +500 and -800.
const winner = () => trade('Long Call', [leg('BTO', 'CALL', 100, 1), leg('STC', 'CALL', 100, 6, 1, '2027-02-19', '2026-12-04')])
const loser = () => trade('Long Call', [leg('BTO', 'CALL', 100, 9), leg('STC', 'CALL', 100, 1, 1, '2027-02-19', '2026-12-08')])

describe('each fill realizes its own result', () => {
    const context = createContext()
    const summarize = (entry: Record<string, unknown>) => context.summarizeLegRealization(context.enrichTradeData(entry))

    test('half of the puts bought back', () => {
        const summary = summarize(partialPut())
        expect(days(summary.realizedByDate)).toEqual({ '2026-12-10': 1000 })
        expect(summary).toMatchObject({ realizedCashFlow: 1000, realizedStock: 0, realizedTotal: 1000, openCashFlow: 1500, hasOpenGroups: true })
        expect(days(summary.openByExpiryDate)).toEqual({ '2027-02-19': 1500 })
        expect(summary.openLots).toMatchObject([{ type: 'PUT', side: 'short', quantity: 5, cash: 1500 }])
    })

    test('option and share results of a wheel are separate and dated', () => {
        const summary = summarize(wheel())
        expect(summary).toMatchObject({ realizedCashFlow: 400, realizedStock: 1000, realizedTotal: 1400, openCashFlow: 200 })
        expect(days(summary.realizedByDate)).toEqual({ '2026-11-20': 200, '2026-12-03': 200, '2026-12-10': 1000 })
    })

    test('called-away shares and the call end on the same day', () => {
        const summary = summarize(trade('Covered Call', [
            shares('BTO', 100, 200), leg('STO', 'CALL', 105, 2, 2),
            shares('STC', 105, 100, '2026-12-15', { isAssignment: true })
        ]))
        expect(days(summary.realizedByDate)).toEqual({ '2026-12-15': 700 })
        expect(summary).toMatchObject({ realizedCashFlow: 200, realizedStock: 500, openCashFlow: 200 })
    })

    test('cash settlement: premium and settlement land on the settlement date', () => {
        const entry = context.enrichTradeData(trade('Cash-Secured Put', [
            leg('STO', 'PUT', 18, 2.1, 1, '2026-12-15', '2026-11-20', { fees: 0.35 }),
            leg('BTC', 'CASH' as 'STOCK', 18, 4, 1, '', '2026-12-16', { strike: 18, multiplier: 100 })
        ]))
        expect(entry.pl).toBe(-190.35)
        expect(days(context.summarizeLegRealization(entry).realizedByDate)).toEqual({ '2026-12-16': -190.35 })
    })

    test('a buyback without a matching sale is realized and flagged', () => {
        const summary = summarize(trade('Cash-Secured Put', [
            leg('STO', 'PUT', 100, 3), leg('BTC', 'PUT', 95, 1, 1, '2027-02-19', '2026-12-10')
        ]))
        expect(summary).toMatchObject({ realizedCashFlow: -100, orphanCloseGroups: 1, openCashFlow: 300 })
    })

    test('the dates of a closed trade add up to its P&L', () => {
        const entry = context.enrichTradeData(trade('Covered Call', [
            shares('BTO', 100, 100, '2026-10-01', { fees: 1 }), leg('STO', 'CALL', 105, 2, 1, '2026-11-20', '2026-10-05', { fees: 0.65 }),
            shares('STC', 97, 100, '2026-12-02', { fees: 1 })
        ]))
        const { realizedByDate } = context.summarizeLegRealization(entry)
        expect(entry.status).toBe('Closed')
        expect(entry.pl).toBe(-102.65)
        expect(days(realizedByDate)).toEqual({ '2026-11-20': 199.35, '2026-12-02': -302 })
    })
})

describe('portfolio totals', () => {
    const context = createContext()
    const stats = context.stats([partialPut(), wheel(), winner(), loser()])

    test('realized P&L is the sum of its three parts', () => {
        expect(stats.totalPL).toBe(-300)
        expect(stats.wheelAssignedPremium).toBe(400)
        expect(stats.openTradeRealizedPL).toBe(2000)
        expect(stats.realizedPL).toBe(2100)
    })

    test('the chart and the ticker table add up to it', () => {
        expect(sum(computeRealizedByDate.call(context as never).realized)).toBeCloseTo(2100, 2)
        const window = { start: new Date(2026, 0, 1), end: new Date(2026, 11, 31) }
        const rows = scopeRealizedToRange.call({ ...context, cumulativePLRange: 'YTD', getCumulativePLRangeWindow: () => window } as never, stats.tickerPL)
        expect(rows.reduce((total: number, row: { realizedPL: number }) => total + row.realizedPL, 0)).toBeCloseTo(2100, 2)
    })
})

describe('drawdown', () => {
    const small = () => trade('Long Call', [leg('BTO', 'CALL', 100, 1), leg('STC', 'CALL', 100, 3, 1, '2027-02-19', '2026-12-11')])

    test('largest fall of the running total', () => {
        expect(createContext().stats([winner(), loser(), small()]).maxDrawdownDollars).toBe(800)
    })

    test('a loss on part of an open trade counts', () => {
        const partialLoss = trade('Long Call', [leg('BTO', 'CALL', 100, 9, 2), leg('STC', 'CALL', 100, 1, 1, '2027-02-19', '2026-12-08')])
        expect(createContext().stats([winner(), partialLoss, small()]).maxDrawdownDollars).toBe(800)
    })
})

test('fills without any date count in the total but on no day', () => {
    const summary = createContext().summarizeLegRealization(trade('Long Call', [
        leg('BTO', 'CALL', 100, 2, 1, '', ''), leg('STC', 'CALL', 100, 3, 1, '', '')
    ]))
    expect(summary.realizedTotal).toBe(100)
    expect([...summary.realizedByDate]).toEqual([])
})

test('a long index option is paid out in cash on the settlement day', () => {
    const payout = { ...leg('STC', 'CALL', 5000, 12, 1, '2026-12-18', '2026-12-18'), type: 'CASH' as never, multiplier: 100 }
    const summary = createContext().summarizeLegRealization(trade('Long Call', [leg('BTO', 'CALL', 5000, 5, 1, '2026-12-18'), payout]))
    expect(summary.realizedTotal).toBe(700)
    expect(summary.hasOpenGroups).toBe(false)
})
