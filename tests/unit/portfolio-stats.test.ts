import { describe, expect, test } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const PAST = '2026-12-18'
const put = (sold: number, bought: number, opened = '2026-11-02', closed = '2026-11-12') => [
    leg('STO', 'PUT', 100, sold, 1, '2027-02-19', opened), leg('BTC', 'PUT', 100, bought, 1, '2027-02-19', closed)]

test('an empty journal has no figures, not NaN', () => {
    expect(createContext().stats([])).toMatchObject({
        totalTrades: 0, totalPL: 0, winRate: 0, profitFactor: 0, totalROI: 0, avgDaysHeld: 0, avgWin: 0, avgLoss: 0, expectancy: 0,
        sharpeRatio: null, sortinoRatio: null, maxDrawdown: 0, collateralAtRisk: 0, realizedPL: 0, unrealizedPL: 0, feeShareOfGross: 0
    })
})

describe('closed trades', () => {
    // +300, -100 and 0 with 1000 at risk each for 10 days.
    const trades = () => [put(4, 1), put(2, 3), put(1, 1)].map((legs, index) =>
        trade('Cash-Secured Put', legs, { ticker: ['aaa', ' AAA ', 'BBB'][index], maxRiskOverride: 1000 }))

    test('worked example', () => {
        const stats = createContext().stats(trades())
        expect(stats).toMatchObject({ totalPL: 200, wins: 1, losses: 1, profitFactor: 3, avgWin: 300, avgLoss: 100, avgWinnerDays: 10, avgLoserDays: 10, avgDaysHeld: 10 })
        expect(stats.winRate).toBeCloseTo(100 / 3, 10)
        expect(stats.expectancy).toBeCloseTo(200 / 3, 10)
        // 200 earned on 3000 for 10 days: 6.667% * 36.5.
        expect(stats.totalROI).toBeCloseTo(200 / 3000 * 100 * 36.5, 8)
    })
    test('only winners: the profit factor has no limit', () => {
        expect(createContext().stats([trade('Cash-Secured Put', put(4, 1))]).profitFactor).toBe(Number.POSITIVE_INFINITY)
    })
    test('spelling does not split a ticker', () => {
        const { items, maxMagnitude } = createContext().stats(trades()).tickerPerformance
        expect(items.map(({ ticker, totalPL, tradeCount, wins, losses, avgPL, winRate }: Record<string, unknown>) => [ticker, totalPL, tradeCount, wins, losses, avgPL, winRate]))
            .toEqual([['AAA', 200, 2, 1, 1, 100, 50], ['BBB', 0, 1, 0, 0, 0, 0]])
        expect(maxMagnitude).toBe(200)
        expect(createContext().calculateTickerPerformance()).toEqual({ items: [], maxMagnitude: 0 })
    })
    test('fees as part of everything won, lost and paid', () => {
        const legs = [leg('STO', 'PUT', 100, 2, 1, undefined, '2026-11-02', { fees: 5 }), leg('BTC', 'PUT', 100, 1, 1, undefined, '2026-11-12', { fees: 5 })]
        const stats = createContext().stats([trade('Cash-Secured Put', legs)])
        expect(stats.totalFees).toBe(10)
        expect(stats.feeShareOfGross).toBeCloseTo(10, 10) // 10 of 90 + 10
    })
})

test('drawdown: +300, -100, -50, +500 falls 150 from a peak of 300', () => {
    const at = (day: number, sold: number, bought: number) => trade('Cash-Secured Put', put(sold, bought, '2026-11-02', `2026-11-${day}`))
    expect(createContext().stats([at(20, 6, 1), at(10, 4, 1), at(12, 1, 2), at(16, 1, 1.5)])).toMatchObject({ maxDrawdownDollars: 150, maxDrawdown: 50 })
})

describe('open positions', () => {
    test('concentration per ticker, largest first', () => {
        const at = (ticker: string | undefined, risk: number) => trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 1)], { ticker, maxRiskOverride: risk })
        const stats = createContext().stats([at('BBB', 100), at('AAA', 600), at(' bbb', 100), at(undefined, 200)])
        expect(stats.collateralAtRisk).toBe(1000)
        expect(stats.collateralByTicker.map(({ ticker, capital, share }: Record<string, unknown>) => [ticker, capital, share]))
            .toEqual([['AAA', 600, 0.6], ['BBB', 200, 0.2], ['UNKNOWN', 200, 0.2]])
        expect(stats.collateralByTicker[0].band).toBe('critical')
        expect(stats.collateralByTicker[1].band).not.toBe('critical')
    })

    test('data problems are listed by ticker', () => {
        const stats = createContext().stats([
            trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 2), leg('BTC', 'PUT', 95, 1)], { ticker: 'ORPH' }),
            trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 2), leg('STO', 'PUT', 90, 1, 1, '2026-12-11'), leg('BTC', 'PUT', 90, 1, 1, '2026-12-11', '2026-12-14')], { ticker: 'LATE' }),
            trade('Long Stock', [shares('BTO', 0, 100)], { ticker: 'FREE' }),
            trade('Wheel', [leg('STO', 'PUT', 100, 2), shares('BTO', 0, 100, '2026-12-15')], { ticker: 'EARLY' })
        ])
        expect(stats.realizationAnomalies).toEqual({
            orphanCloseGroups: 1, closeAfterExpiryLegs: 1, tickers: ['ORPH', 'LATE'], unpricedShareLegs: 1, unpricedShareTickers: ['FREE'], assumedShareTickers: ['EARLY']
        })
    })

    test('unpriced positions are named once, in order', () => {
        const open = (ticker: string) => trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 1)], { ticker })
        expect(createContext().stats([open('b'), open('A'), open('B'), open('')]).unrealizedQuoteCoverage).toEqual({ marked: 0, total: 4, unmarkedTickers: ['A', 'B'] })
    })
})

describe('wheel and PMCC table', () => {
    const rows = (...trades: Record<string, unknown>[]) => createContext({ quotes: { TST: 100 } }).stats(trades).assignmentStats

    test('assigned put with a covered call: 100 a share less 2.00 and 1.50 premium', () => {
        const stats = rows(trade('Wheel', [
            leg('STO', 'PUT', 100, 2, 1, PAST, '2026-12-01'), shares('BTO', 100, 100, PAST, { isAssignment: true }), leg('STO', 'CALL', 105, 1.5, 1, '2027-01-15', '2026-12-21')
        ]))
        expect(stats).toMatchObject({ totalAssignments: 1, totalPremiumCollected: 350, totalCoveredCalls: 1 })
        expect(stats.assignments[0]).toMatchObject({
            positionType: 'wheel', strike: 100, shares: 100, initialPutPremium: 200, callPremium: 150, assignmentCostBasis: 10000,
            effectiveCostBasis: 9650, costBasisPerShare: 96.5, assignmentDate: PAST, activeShortCalls: 1, coveredShares: 100, uncoveredShares: 0, coverageStatus: 'full'
        })
        expect(stats.assignments[0].premiumHistory.map(({ amount, category, label }: Record<string, unknown>) => [amount, category, label])).toEqual([
            [200, 'PUT', 'Dec 1, 2026 · Sell Put to Open'], [150, 'CALL', 'Dec 21, 2026 · Sell Call to Open']
        ])
    })

    test('shares bought at two prices are averaged; one of two lots covered', () => {
        const [row] = rows(trade('Wheel', [shares('BTO', 100, 100, '2026-12-01'), shares('BTO', 90, 100, '2026-12-02'), leg('STO', 'CALL', 105, 1)])).assignments
        expect(row).toMatchObject({ strike: 95, shares: 200, coverageStatus: 'partial', coveredShares: 100, uncoveredShares: 100, assignmentDate: '2026-12-01' })
    })

    test('assigned put whose shares are booked elsewhere', () => {
        const [row] = rows(trade('Cash-Secured Put', [leg('STO', 'PUT', 50, 1, 2, PAST, PAST, { isAssignment: true })])).assignments
        expect(row).toMatchObject({ positionType: 'wheel', strike: 50, shares: 200, effectiveCostBasis: 9800, costBasisPerShare: 49, assignmentDate: PAST, coverageStatus: 'none' })
    })

    test('finished wheel: bought back calls count with their result', () => {
        const [row] = rows(trade('Wheel', [
            leg('STO', 'PUT', 100, 2, 1, PAST, '2026-12-01'), shares('BTO', 100, 100, PAST, { isAssignment: true }),
            leg('STO', 'CALL', 105, 1.5, 1, '2027-01-15', '2026-12-19'), leg('BTC', 'CALL', 105, 0.5, 1, '2027-01-15', '2026-12-21'), shares('STC', 104, 100, '2026-12-21')
        ])).assignments
        expect(row).toMatchObject({ callPremium: 100, coveredCallCount: 1, premiumCollected: 300, costBasisPerShare: 97, activeShortCalls: 0 })
        expect(row.premiumHistory.at(-1).label).toBe('Dec 21, 2026 · Buy Call to Close')
    })

    test('PMCC: 25.00 paid for the long call less 2.00 and 1.00 for the short ones', () => {
        const stats = rows(trade("Poor Man's Covered Call", [
            leg('BTO', 'CALL', 80, 25, 1, '2028-01-21', '2026-11-02'), leg('STO', 'CALL', 110, 2, 1, PAST, '2026-11-10'), leg('STO', 'CALL', 112, 1, 1, '2027-01-15', '2026-12-21')
        ]))
        expect(stats.assignments[0]).toMatchObject({
            positionType: 'pmcc', strike: 112, longCallCost: 2500, callPremium: 300, premiumCollected: 300, coveredCallCount: 2,
            assignmentCostBasis: 2500, effectiveCostBasis: 2200, costBasisPerShare: 22, assignmentDate: '2026-11-02', activeShortCalls: 1, coverageStatus: 'full'
        })
        expect(stats.assignments[0].premiumHistory.map((entry: { category: string }) => entry.category)).toEqual(['LONG_CALL', 'CALL', 'CALL'])
    })

    test('PMCC without a short call shows the strike of the long call that runs longest', () => {
        const [row] = rows(trade('PMCC', [leg('BTO', 'CALL', 90, 20, 1, '2027-06-18', '2026-11-02'), leg('BTO', 'CALL', 80, 25, 1, '2028-01-21', '2026-12-01')])).assignments
        expect(row).toMatchObject({ assignmentDate: '2026-12-01', coverageStatus: 'none', longCallCost: 4500 })
    })
})

describe('held shares and the closed-trade figures', () => {
    test('shares with nothing realized yet are not a closed trade', () => {
        const stats = createContext({ quotes: { TST: 105 } }).stats([
            trade('Cash-Secured Put', put(4, 1)), trade('Protective Put', [shares('BTO', 100, 100), leg('BTO', 'PUT', 95, 2)]), trade('Long Stock', [shares('BTO', 100, 10)])
        ])
        expect(stats).toMatchObject({ closedTrades: 1, winRate: 100, realizedPL: 300, unrealizedPL: 500 - 200 + 50 })
    })

    test('the premium of an assigned put is realized, so that trade still counts', () => {
        const assigned = trade('Wheel', [leg('STO', 'PUT', 100, 2, 1, PAST), shares('BTO', 100, 100, PAST, { isAssignment: true })])
        const elsewhere = trade('Cash-Secured Put', [leg('STO', 'PUT', 50, 1, 1, PAST)], { status: 'Assigned' })
        expect(createContext({ quotes: { TST: 105 } }).stats([assigned, elsewhere])).toMatchObject({ closedTrades: 2, wins: 2, realizedPL: 300, unrealizedPL: 500 })
    })
})

test('shares from an exercised PMCC long call stay in the unrealized total', () => {
    // Call 90 bought for 12 and exercised, now 100 shares at 90. At 95: +500 on the shares.
    const context = createContext({ quotes: { TST: 95 } })
    const stats = context.stats([trade("Poor Man's Covered Call", [
        leg('BTO', 'CALL', 90, 12), leg('STC', 'CALL', 90, 0, 1, undefined, '2026-12-14'), shares('BTO', 90, 100, '2026-12-14')
    ])])
    expect(context.trades[0].lifecycleStatus).toBe('awaiting_coverage')
    expect(stats).toMatchObject({ realizedPL: -1200, unrealizedPL: 500 })
})
