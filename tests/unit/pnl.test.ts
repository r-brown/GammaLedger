import { describe, expect, test } from 'vitest'
import { calculateBasisROI } from '@calculations/pnl'
import { leg, trade } from './helpers/legs'
import { createContext } from './helpers/context'

describe('ROI', () => {
    test('100 earned on 1000 at risk in 10 days', () => {
        const context = createContext()
        const closed = context.enrichTradeData(trade('Long Put', [
            leg('BTO', 'PUT', 100, 10, 1, '2026-12-18', '2026-11-02'),
            leg('STC', 'PUT', 100, 11, 1, '2026-12-18', '2026-11-12')
        ], { maxRiskOverride: 1000 }))
        expect(closed.pl).toBe(100)
        expect(closed.daysHeld).toBe(10)
        expect(closed.roi).toBe(10)
        expect(closed.annualizedROI).toBe(365)
        expect(context.calculateMonthlyROI(closed)).toBe(30)
        expect(context.calculateWeeklyROI(closed)).toBe(7)
    })

    test('period returns are only given for finished trades', () => {
        const context = createContext()
        const open = context.enrichTradeData(trade('Long Put', [leg('BTO', 'PUT', 100, 10)]))
        expect(context.calculateAnnualizedROI(open)).toBe(0)
        expect(context.calculateMonthlyROI(open)).toBe(0)
        expect(context.calculateWeeklyROI(open)).toBe(0)
    })

    test('there is no return on a risk without a limit, for the trade or any period', () => {
        const context = createContext()
        // Sold for 200, bought back for 100: +100 on a loss that had no limit.
        const closed = context.enrichTradeData(trade('Short Call', [
            leg('STO', 'CALL', 100, 2, 1, '2026-12-18', '2026-11-02'),
            leg('BTC', 'CALL', 100, 1, 1, '2026-12-18', '2026-11-12')
        ]))
        expect(closed.pl).toBe(100)
        expect([closed.roi, closed.weeklyROI, closed.monthlyROI, closed.annualizedROI]).toEqual([null, null, null, null])
    })

    test('return on a held-share basis is undefined once premium has paid for the shares', () => {
        expect(calculateBasisROI(500, 10000)).toBe(5)
        expect(calculateBasisROI(2467, -164)).toBeNull()
    })
})

describe('values without enriched fields', () => {
    const context = createContext()
    const legs = [leg('STO', 'PUT', 100, 2), leg('BTC', 'PUT', 100, 1, 1, undefined, '2026-12-11')]

    test('P&L and ROI come from the legs', () => {
        expect(context.calculatePL({ legs })).toBe(100)
        expect(context.calculatePL({})).toBe(0)
        expect(context.calculateRealizedPL({ status: 'Closed', pl: 'x' })).toBe(0)
        // 100 on 9800 at risk for 10 days: 1.02%, times 36.5.
        expect(context.calculateAnnualizedROI({ status: 'Closed', openedDate: '2026-12-01', closedDate: '2026-12-11', legs })).toBe(37.23)
        expect(context.calculateROI({ legs: [leg('STO', 'CALL', 100, 2)] })).toBeNull()
    })

    test('capital at risk: your limit, the legs, then a stored amount', () => {
        expect(context.getCapitalAtRisk({ maxRiskOverride: 500, legs })).toBe(500)
        expect(context.getCapitalAtRisk({ legs, capitalAtRisk: 1 })).toBe(9800)
        expect(context.getCapitalAtRisk({ capitalAtRisk: 700, maxRisk: 600 })).toBe(700)
        expect(context.getCapitalAtRisk({ maxRisk: Number.POSITIVE_INFINITY })).toBe(Number.POSITIVE_INFINITY)
        expect(context.getCapitalAtRisk({})).toBe(0)
    })

    test('days to expiration', () => {
        expect(context.calculateDTE('2026-12-24', { status: 'Open' })).toBe(2)
        expect(context.calculateDTE('2026-12-18', { status: 'Open' })).toBe(0)
        expect(context.calculateDTE('2026-12-24', { status: 'Closed' })).toBe(0)
        expect(context.calculateDTE('', { status: 'Open', strategy: 'PMCC', pmccShortExpiration: '2026-12-31' })).toBe(9)
        expect(context.calculateDTE('', { status: 'Open', strategy: 'PMCC' })).toBeNull()
    })

    test('no trade, no figures', () => {
        for (const name of ['calculatePL', 'calculateRealizedPL', 'calculateMaxRisk', 'calculateAnnualizedROI', 'calculateDaysHeld']) expect(context[name](null)).toBe(0)
    })
})

describe('ROI of a trade that is partly closed', () => {
    test('P&L of the whole trade on the most it had at risk, not on what is left', () => {
        // 10 puts at 100 for 3: 97,000 at risk. 9 bought back at 1: 3000 - 900 = 2100, 2.16%.
        const enriched = createContext().enrichTradeData(trade('Cash-Secured Put', [
            leg('STO', 'PUT', 100, 3, 10), leg('BTC', 'PUT', 100, 1, 9, undefined, '2026-12-14')
        ]))
        expect(enriched).toMatchObject({ maxRisk: 9700, pl: 2100, roi: 2.16 })
    })

    test('your own risk limit still decides', () => {
        const enriched = createContext().enrichTradeData(trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 3)], { maxRiskOverride: 3000 }))
        expect(enriched.roi).toBe(10)
    })
})
