import { describe, expect, test } from 'vitest'
import { summarizeTradeReturns } from '@calculations/trade-returns'
import { createContext } from './helpers/context'
import { leg, trade } from './helpers/legs'
import { simulateTrades } from './helpers/random'

// True Sharpe of the simulated process: 0.0004 / 0.01 * sqrt(365) = 0.764.
const TRUE_SHARPE = 0.0004 / 0.01 * Math.sqrt(365)

describe('Sharpe and Sortino from trade returns', () => {
    test.each([
        ['7 days', () => 7], ['30 days', () => 30], ['45 days', () => 45], ['1 to 90 days', (index: number) => 1 + (index * 37) % 90]
    ])('the holding period does not change the Sharpe ratio: %s', (_, daysOf) => {
        const { sharpe, mean, stdDev } = summarizeTradeReturns(simulateTrades(20000, daysOf, 0.0004, 0.01, 11))
        expect(Math.abs(sharpe! / TRUE_SHARPE - 1)).toBeLessThan(0.08)
        expect(mean).toBeCloseTo(0.0004, 4)
        expect(stdDev).toBeCloseTo(0.01, 3)
    })

    test('worked example', () => {
        // Five trades +2% and five -1%, one day each: m = 0.5%, v = 10 * 1.5%^2 / 9, losses 5 * 1%^2 / 10.
        const trades = Array.from({ length: 10 }, (_, index) => ({ r: index % 2 ? -0.01 : 0.02, days: 1 }))
        const { sharpe, sortino } = summarizeTradeReturns(trades)
        expect(sharpe).toBeCloseTo(0.005 / Math.sqrt(0.00025) * Math.sqrt(365), 8)
        expect(sortino).toBeCloseTo(0.005 / Math.sqrt(0.00005) * Math.sqrt(365), 8)
    })

    test('nine trades are too few', () => {
        const summary = summarizeTradeReturns(simulateTrades(9, () => 10, 0.001, 0.01, 1))
        expect(summary).toMatchObject({ sharpe: null, sortino: null, shocks: [] })
        expect(summarizeTradeReturns([])).toMatchObject({ mean: 0, stdDev: 0, sharpe: null, sortino: null })
    })

    test('identical trades have no Sharpe ratio, trades without a loss an infinite Sortino', () => {
        const same = summarizeTradeReturns(Array.from({ length: 12 }, () => ({ r: 0.02, days: 7 })))
        expect(same.sharpe).toBeNull()
        expect(same.sortino).toBe(Number.POSITIVE_INFINITY)
        expect(summarizeTradeReturns(Array.from({ length: 12 }, () => ({ r: 0, days: 7 }))).sortino).toBeNull()
    })
})

test('trades without a risk limit are left out of the portfolio ratios', () => {
    const month = (index: number) => `2026-${String(index + 1).padStart(2, '0')}`
    const spread = (index: number, exit: number) => trade('Bull Put Spread', [
        leg('STO', 'PUT', 100, 2, 1, '2027-02-19', `${month(index)}-01`), leg('BTO', 'PUT', 95, 1, 1, '2027-02-19', `${month(index)}-01`),
        leg('BTC', 'PUT', 100, exit, 1, '2027-02-19', `${month(index)}-11`), leg('STC', 'PUT', 95, 0.5, 1, '2027-02-19', `${month(index)}-11`)
    ])
    const naked = trade('Short Call', [leg('STO', 'CALL', 100, 2, 1, '2027-02-19', '2026-03-01'), leg('BTC', 'CALL', 100, 1, 1, '2027-02-19', '2026-03-05')])
    const nine = Array.from({ length: 9 }, (_, index) => spread(index, index % 3 ? 0.7 : 2.5))
    expect(createContext().stats([...nine, naked]).sharpeRatio).toBeNull()
    const ten = createContext().stats([...nine, spread(9, 0.7), naked])
    expect(ten.sharpeRatio).not.toBeNull()
    expect(ten.dailyReturns).toHaveLength(10)
})
