// Dividends in the P&L. Every expected value is worked out by hand in the comments.
import { buildMCPAssignment, buildMCPTrade } from '../../src/integrations/mcp'
import { describe, expect, it, test } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'
import { createApp } from './helpers/app'
import { parseStorageSchema } from '../../src/core/migration'
import { dividendsOf } from '../../src/trades/dividends'
import { scopeRealizedToRange } from '../../src/ui/tables/ticker-pl-range'

const paid = (amount: number, date = '2026-12-10') => ({ date, amount })
const near = (value: number) => expect.closeTo(value, 6)

/** Put sold for 2, assigned at 50 (cost 5000), a call sold for 1 still open. */
const wheel = (extra: Record<string, unknown> = {}) => trade('Wheel', [
    leg('STO', 'PUT', 50, 2, 1, '2026-11-20', '2026-11-02'),
    shares('BTO', 50, 100, '2026-11-20', { isAssignment: true }),
    leg('STO', 'CALL', 55, 1, 1, '2027-02-19', '2026-12-01')
], extra)

describe('one trade', () => {
    it('adds dividends to a closed trade and to its return', () => {
        // Shares 5000 -> 5200 = 200, plus 24 + 26 dividends = 250.
        const legs = () => [shares('BTO', 50, 100, '2026-11-02'), shares('STC', 52, 100, '2026-12-15')]
        const app = createContext()
        const plain = app.enrichTradeData(trade('Long Stock', legs(), { maxRiskOverride: 5000 }))
        const with50 = app.enrichTradeData(trade('Long Stock', legs(), { maxRiskOverride: 5000, dividends: [paid(24), paid(26, '2026-12-20')] }))
        expect([plain.pl, plain.roi]).toEqual([200, 4])
        expect([with50.pl, with50.roi, with50.dividendTotal, with50.cashFlow]).toEqual([250, 5, 50, 200])
        // Paid after the sale: the trade still closed on the day of the sale.
        expect([with50.closedDate, with50.status]).toEqual([plain.closedDate, plain.status])
        const { realizedByDate, realizedTotal } = app.summarizeLegRealization(with50)
        expect(Object.fromEntries(realizedByDate)).toEqual({ '2026-12-10': 24, '2026-12-15': 200, '2026-12-20': 26 })
        expect(realizedTotal).toBe(250)
    })

    it('lowers the effective cost basis of a wheel, and not the assignment basis', () => {
        const app = createContext({ quotes: { TST: 51 } })
        const before = app.enrichTradeData(wheel())
        const after = app.enrichTradeData(wheel({ dividends: [paid(30)] }))
        // 5000 - 200 - 100 = 4700; less 30 = 4670. Worth 5100: 400, and 430 with the dividend.
        expect([before.effectiveCostBasis, before.pl]).toEqual([4700, 400])
        expect([after.effectiveCostBasis, after.pl, after.unrealizedPL]).toEqual([4670, 430, 430])
        expect(after.roi).toBeCloseTo(430 / 4670 * 100, 2)
        expect(app.computeWheelEffectiveCostBasis(after).assignmentCostBasis).toBe(5000)
        expect([after.status, after.wheelCoverage, after.maxRisk]).toEqual([before.status, before.wheelCoverage, before.maxRisk])
    })

    it('keeps the dividend apart from the premium', () => {
        const app = createContext()
        const realization = app.summarizeLegRealization(app.enrichTradeData(wheel({ dividends: [paid(30)] })))
        expect(realization).toMatchObject({ realizedCashFlow: 200, realizedStock: 0, realizedDividends: 30, realizedTotal: 230 })
    })

    it('charges the dividend to shares sold short', () => {
        // Sold at 50, now 48: +200, less 24 paid.
        const app = createContext({ quotes: { TST: 48 } })
        const short = app.enrichTradeData(trade('Short Stock', [leg('STO', 'STOCK', null, 50, 100, '')], { dividends: [paid(-24)] }))
        expect(short.pl).toBe(176)
    })

    it('moves the break-even', () => {
        // Bought at 50, 1 per share received: even at 49.
        const app = createContext()
        const open = app.getOpenPosition(trade('Long Stock', [shares('BTO', 50, 100)], { dividends: [paid(100)] }))
        expect(open.bookedCash).toBe(-4900)
    })

    it('names dividends in the P&L tooltip only when there are any', () => {
        const app = createContext()
        const text = (extra: object) => app.buildFormulaTooltipContent(app.enrichTradeData(wheel(extra)), 'pl')
        expect(text({ dividends: [paid(30)] })).toContain('Dividends')
        expect(text({})).not.toContain('Dividends')
    })
})

describe('the portfolio', () => {
    const trades = () => [
        wheel({ ticker: 'AAA', dividends: [paid(30)] }),
        // 200 on the shares + 50.
        trade('Long Stock', [shares('BTO', 50, 100, '2026-11-02'), shares('STC', 52, 100, '2026-12-15')], { ticker: 'BBB', dividends: [paid(50)] }),
        // Held at 40, now 41: 100 open + 10.
        trade('Long Stock', [shares('BTO', 40, 100)], { ticker: 'CCC', dividends: [paid(10)] })
    ]
    const app = createContext({ quotes: { AAA: 51, CCC: 41 } })
    const stats = app.stats(trades())

    test('realized and unrealized add up, each dividend counted once', () => {
        // Realized: 200 put + 30, 250, 10 = 490. Unrealized: wheel 430 - 230 = 200, CCC 110 - 10 = 100.
        expect(stats.realizedPL).toEqual(near(490))
        expect(stats.unrealizedPL).toEqual(near(300))
        expect(stats.wheelAssignedPremium).toBe(200)
        expect([stats.dividendIncome, stats.closedDividendIncome]).toEqual([90, 50])
        expect(stats.closedTradesPL + stats.wheelAssignedPremium + stats.openTradeRealizedPL).toEqual(near(490))
    })
    test('without dividends only the realized part changes', () => {
        const plain = createContext({ quotes: { AAA: 51, CCC: 41 } }).stats(trades().map(item => ({ ...item, dividends: undefined })))
        expect(stats.realizedPL - plain.realizedPL).toEqual(near(90))
        expect(stats.unrealizedPL).toEqual(near(plain.unrealizedPL))
        expect(plain.dividendIncome).toBe(0)
    })
    test('per ticker', () => {
        const rows = Object.fromEntries(stats.tickerPL.map((row: Record<string, unknown>) => [row.ticker, [row.dividends, row.realizedPL, row.unrealizedPL]]))
        expect(rows).toEqual({ AAA: [30, near(230), near(200)], BBB: [50, near(250), 0], CCC: [10, near(10), near(100)] })
    })
    test('per ticker inside a date range', () => {
        const window = { start: new Date(2026, 11, 11), end: new Date(2026, 11, 31) }
        const scoped = scopeRealizedToRange.call({ ...app, cumulativePLRange: 'MTD', getCumulativePLRangeWindow: () => window } as never, stats.tickerPL)
        // All dividends were paid on the 10th; the sale of BBB was on the 15th.
        expect(scoped.map(row => [row.ticker, row.dividends, row.realizedPL]).sort()).toEqual([['AAA', 0, 0], ['BBB', 0, 200], ['CCC', 0, 0]])
    })
})

describe('Credit Playbook', () => {
    const rows = (item: Record<string, unknown>) => {
        const app = createContext()
        return app.extractCreditPlaybookLegPairs([{ trade: app.enrichTradeData(item) }])
    }
    it('shows dividends apart from the stock profit', () => {
        // Covered call: call 100 expired, shares 5000 -> 5200, dividend 30.
        const closed = trade('Covered Call', [
            shares('BTO', 50, 100, '2026-11-02'), leg('STO', 'CALL', 55, 1, 1, '2026-11-20', '2026-11-02'), shares('STC', 52, 100, '2026-12-01')
        ], { dividends: [paid(30)] })
        expect(rows(closed)).toMatchObject([{ optionPL: 100, realizedStockPL: 200, dividendPL: 30, allInPL: 330 }])
    })
})

describe('storage', () => {
    it('keeps dividends when a trade is saved and loaded', () => {
        const app = createApp()
        const saved = app.buildTradeStorageSnapshot(app.enrichTradeData(wheel({ dividends: [{ ...paid(30), note: 'Special' }] })))
        expect(saved.dividends).toEqual([{ date: '2026-12-10', amount: 30, note: 'Special' }])
        expect(saved).not.toHaveProperty('dividendTotal')
        const [loaded] = parseStorageSchema(JSON.parse(JSON.stringify({ version: '2.5', exportDate: '2026-12-22', trades: [saved] }))).trades
        expect(app.enrichTradeData(loaded).dividendTotal).toBe(30)
    })
    it('adds nothing to trades without dividends', () => {
        const app = createApp()
        expect(app.buildTradeStorageSnapshot(app.enrichTradeData(wheel()))).not.toHaveProperty('dividends')
    })
    it('ignores entries without an amount', () => {
        const entries = [null, 7, { date: '2026-12-10' }, { date: '2026-12-10', amount: 'x' }, { date: 'soon', amount: '5' }, { amount: 0, date: '2026-12-10' }]
        expect(dividendsOf({ dividends: entries })).toEqual([{ date: '', amount: 5 }])
        expect(dividendsOf({ dividends: 'none' })).toEqual([])
        expect(dividendsOf(null)).toEqual([])
    })
    it('books a dividend without a date with the last leg', () => {
        const app = createContext()
        const { realizedByDate } = app.summarizeLegRealization(app.enrichTradeData(trade('Long Stock', [shares('BTO', 40, 100, '2026-12-03')], { dividends: [{ amount: 5 }] })))
        expect([...realizedByDate.values()]).toEqual([5])
    })
    it('keeps the dividends of all merged trades', () => {
        const app = createApp()
        const parts = [paid(30), paid(12, '2026-09-10')].map(entry => app.enrichTradeData(trade('Long Stock', [shares('BTO', 40, 100)], { dividends: [entry] })))
        expect(app.createMergedTradeFromTrades(parts).dividends).toEqual([paid(12, '2026-09-10'), paid(30)])
    })
})

test('the MCP context names the dividends', () => {
    const app = createContext()
    expect(app.buildMCPTrade(app.enrichTradeData(wheel({ dividends: [paid(30)] })), { isOpen: true }).dividends).toBe(30)
    expect(app.buildMCPTrade(app.enrichTradeData(wheel()), { isOpen: true })).not.toHaveProperty('dividends')
})

it('every MCP summary of a trade names its dividends', () => {
    const trade = { id: 'T1', pl: 124, dividendTotal: 24 }
    expect(buildMCPTrade(trade as never)).toMatchObject({ pl: 124, dividends: 24 })
    expect(buildMCPAssignment({ trade } as never)).toMatchObject({ pl: 124, dividends: 24 })
})
