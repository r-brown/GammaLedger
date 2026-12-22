import { describe, expect, test } from 'vitest'
import type { NormalizedLeg } from '@types-gl/leg'
import { computeOpenRisk } from '@calculations/peak-risk'
import { EXPIRATION, leg, shares, trade } from './helpers/legs'
import { createContext } from './helpers/context'
import { POSITIONS } from './helpers/positions'

const maxRisk = (strategy: string, legs: NormalizedLeg[], extra = {}) =>
    createContext().enrichTradeData(trade(strategy, legs, extra)).maxRisk
const PAST = '2026-12-18'

describe('max risk of open trades', () => {
    test.each(POSITIONS)('$name: $loss, whatever the trade is called', ({ name, legs, loss }) => {
        const expected = loss === 'unlimited' ? Infinity : loss
        expect(maxRisk(name, legs)).toBeCloseTo(expected, 2)
        expect(maxRisk('Bull Put Spread', legs)).toBeCloseTo(expected, 2)
        expect(maxRisk('', legs)).toBeCloseTo(expected, 2)
    })

    test('opening fees are part of the loss', () => {
        expect(maxRisk('Bull Put Spread', [
            leg('STO', 'PUT', 100, 3, 1, undefined, undefined, { fees: 0.65 }),
            leg('BTO', 'PUT', 95, 1.5, 1, undefined, undefined, { fees: 0.65 })
        ])).toBeCloseTo(351.3, 2)
    })

    test('a value entered by the user wins', () => {
        expect(maxRisk('Cash-Secured Put', [leg('STO', 'PUT', 100, 3)], { maxRiskOverride: 500 })).toBe(500)
    })

    test('after closing 5 of 10 puts only the other 5 count, with half of the opening fee', () => {
        expect(maxRisk('Cash-Secured Put', [
            leg('STO', 'PUT', 100, 3, 10, undefined, undefined, { fees: 6.5 }),
            leg('BTC', 'PUT', 100, 1, 5, undefined, '2026-12-10')
        ])).toBeCloseTo(5 * 9700 + 3.25, 2)
    })

    test('assigned shares with a covered call: the put is gone', () => {
        expect(maxRisk('Wheel', [
            leg('STO', 'PUT', 100, 3, 1, PAST), shares('BTO', 100, 100, PAST),
            leg('STO', 'CALL', 105, 2, 1, undefined, '2026-12-21')
        ])).toBeCloseTo(9800, 2)
    })

    test('contract size comes from the leg', () => {
        expect(maxRisk('Cash-Secured Put', [leg('STO', 'PUT', 100, 3, 1, undefined, undefined, { multiplier: 10 })])).toBeCloseTo(970, 2)
    })

    test('incomplete legs keep the stored value', () => {
        const noStrike = leg('STO', 'PUT', null, 3)
        expect(maxRisk('Cash-Secured Put', [noStrike], { maxRisk: 1234 })).toBe(1234)
        const unpricedShares = { ...shares('BTO', 0, 100), action: 'BUY', isOpening: true, strike: null, cashFlow: 0 }
        expect(computeOpenRisk([unpricedShares], new Date('2026-12-22T18:00:00Z'))).toBeNull()
    })
})

describe('max risk of finished trades: the most that was at stake', () => {
    test('put assigned, call sold, shares called away', () => {
        expect(maxRisk('Wheel', [
            leg('STO', 'PUT', 100, 3, 1, '2026-10-16', '2026-10-01'), shares('BTO', 100, 100, '2026-10-19'),
            leg('STO', 'CALL', 105, 2, 1, '2026-11-20', '2026-10-20'), shares('STC', 105, 100, '2026-11-20')
        ])).toBeCloseTo(9700, 2)
    })

    test('call assigned early: never counted as uncovered', () => {
        expect(maxRisk('Covered Call', [
            shares('BTO', 100, 100, '2026-11-02'), leg('STO', 'CALL', 105, 2, 1, EXPIRATION, '2026-11-02'),
            shares('STC', 105, 100, '2026-12-10')
        ])).toBeCloseTo(9800, 2)
    })

    test('expired iron condor with a wider put side', () => {
        const legs = POSITIONS.find(position => position.name === 'Iron Condor')!.legs.map(entry => ({ ...entry, expirationDate: PAST }))
        expect(maxRisk('Iron Condor', legs)).toBeCloseTo(850, 2)
    })

    test('a close mistyped to a date before its opening does not leave the other leg uncovered', () => {
        expect(maxRisk('Bull Put Spread', [
            leg('BTO', 'PUT', 95, 1.5, 1, PAST, '2026-12-10'), leg('STO', 'PUT', 100, 3, 1, PAST, '2026-12-10'),
            leg('BTC', 'PUT', 100, 2, 1, PAST, '2026-12-14'), leg('STC', 'PUT', 95, 1, 1, PAST, '2026-11-14')
        ])).toBeCloseTo(350, 2)
    })

    test('spread assigned, shares and long put sold the same day: the put still protected the shares', () => {
        expect(maxRisk('Bull Put Spread', [
            leg('BTO', 'PUT', 95, 1.5, 1, PAST, '2026-12-01'), leg('STO', 'PUT', 100, 3, 1, PAST, '2026-12-01'),
            shares('BTO', 100, 100, '2026-12-10'), shares('STC', 80, 100, '2026-12-10'),
            leg('STC', 'PUT', 95, 15, 1, PAST, '2026-12-10')
        ])).toBeCloseTo(350, 2)
    })

    test('without dates: the position as it was opened', () => {
        expect(maxRisk('Bull Put Spread', [
            leg('STO', 'PUT', 100, 3, 1, PAST, ''), leg('BTO', 'PUT', 95, 1.5, 1, PAST, '')
        ])).toBeCloseTo(350, 2)
    })
})

test('the portfolio counts positions whose risk has no limit', () => {
    const stats = createContext().stats([
        trade('Short Call', [leg('STO', 'CALL', 105, 2)]),
        trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 3)]),
        trade('Short Call', [leg('STO', 'CALL', 105, 2, 1, PAST)])
    ])
    expect(stats.unlimitedRiskPositions).toBe(1)
    expect(stats.unlimitedRiskClosedTrades).toBe(1)
    expect(stats.collateralAtRisk).toBeCloseTo(9700, 2)
})

describe('max risk tooltip', () => {
    const tooltip = (strategy: string, legs: NormalizedLeg[], extra = {}) => {
        const context = createContext()
        return context.buildFormulaTooltipContent(context.enrichTradeData(trade(strategy, legs, extra)), 'maxRisk') as string
    }

    test('shows the two amounts the result is made of', () => {
        const html = tooltip('Bull Put Spread', [leg('STO', 'PUT', 100, 3), leg('BTO', 'PUT', 95, 1.5)])
        expect(html).toContain('−(net cash received + lowest value at expiration)')
        for (const amount of ['$150.00', '-$500.00', '$350.00']) expect(html).toContain(amount)
    })

    test('says so when there is no limit or the user set the value', () => {
        expect(tooltip('Short Call', [leg('STO', 'CALL', 105, 2)])).toContain('∞ (Unlimited)')
        expect(tooltip('Cash-Secured Put', [leg('STO', 'PUT', 100, 3)], { maxRiskOverride: 500 })).toContain('Set by you')
    })
})
