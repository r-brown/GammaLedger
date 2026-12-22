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

    test('return on a held-share basis is undefined once premium has paid for the shares', () => {
        expect(calculateBasisROI(500, 10000)).toBe(5)
        expect(calculateBasisROI(2467, -164)).toBe(0)
    })
})
