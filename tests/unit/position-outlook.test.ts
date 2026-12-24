// What an open position can still end with. Expected values are worked out by hand in the comments.
import { describe, expect, it } from 'vitest'
import { positionOutlook } from '@calculations/position-outlook'
import { createContext } from './helpers/context'

const leg = (orderType: string, type: string, strike: number, premium: number, executionDate: string, expirationDate: string, extra = {}) =>
    ({ orderType, type, strike, premium, quantity: 1, multiplier: 100, fees: 0, executionDate, expirationDate, ...extra })
const trade = (strategy: string, legs: object[]) => ({ id: 'T', ticker: 'XYZ', strategy, status: 'Open', legs: legs.map((item, index) => ({ id: `T-L${index + 1}`, ...item })) })
const app = createContext({ now: '2026-12-24T15:00:00Z' })
const outlook = (item: object, price: number | null = null) => {
    const open = app.getOpenPosition(item)
    return open && positionOutlook(open.positions, open.bookedCash, price)
}

/** Sold 305 put, bought 300 put, both rolled from December to January. */
const rolledSpread = trade('Bull Put Spread', [
    leg('BTO', 'PUT', 300, 8, '2026-10-22', '2026-12-18'), leg('STO', 'PUT', 305, 9.5, '2026-10-22', '2026-12-18'),
    leg('STC', 'PUT', 300, 14, '2026-11-30', '2026-12-18'), leg('BTC', 'PUT', 305, 16.8, '2026-11-30', '2026-12-18'),
    leg('BTO', 'PUT', 300, 18, '2026-11-30', '2027-01-15'), leg('STO', 'PUT', 305, 20.5, '2026-11-30', '2027-01-15')
])

describe('positionOutlook', () => {
    it('counts the closed legs of a rolled spread', () => {
        // Cash: -800 + 950 + 1400 - 1680 - 1800 + 2050 = 120. Worst: 120 - 500. Break-even: 305 - 1.20.
        expect(outlook(rolledSpread, 289.42)).toEqual({
            legs: [expect.objectContaining({ strike: 300, net: 1 }), expect.objectContaining({ strike: 305, net: -1 })],
            expiration: '2027-01-15', severalExpirations: false,
            breakEvens: [303.8], best: 120, worst: -380, atPrice: -380
        })
        // Realized: 120 less the open credit of 250.
        expect(app.calculateRealizedPL(rolledSpread)).toBeCloseTo(-130, 2)
    })

    it('includes fees in a cash-secured put', () => {
        // 200 - 1 = 199 cash; 50 - 1.99 = 48.01; worst at $0: 199 - 5000.
        const put = trade('Cash-Secured Put', [leg('STO', 'PUT', 50, 2, '2026-12-01', '2027-02-19', { fees: 1 })])
        expect(outlook(put, 52)).toMatchObject({ breakEvens: [48.01], best: 199, worst: -4801, atPrice: 199 })
    })

    it('has two break-evens and no floor for a short strangle', () => {
        // 300 cash: 90 - 3 and 110 + 3.
        const strangle = trade('Short Strangle', [leg('STO', 'PUT', 90, 1.5, '2026-12-01', '2027-02-19'), leg('STO', 'CALL', 110, 1.5, '2026-12-01', '2027-02-19')])
        expect(outlook(strangle, 100)).toMatchObject({ breakEvens: [87, 113], best: 300, worst: 'unlimited', atPrice: 300 })
    })

    it('has no ceiling for a long call', () => {
        const call = trade('Long Call', [leg('BTO', 'CALL', 100, 4, '2026-12-01', '2027-02-19')])
        expect(outlook(call, 100)).toMatchObject({ breakEvens: [104], best: 'unlimited', worst: -400, atPrice: -400 })
    })

    it('counts assigned shares with the call sold on them', () => {
        // Cash: 200 - 5000 + 100 = -4700. Capped at 52: 5200 - 4700. Break-even 47.
        const wheel = trade('Wheel', [
            leg('STO', 'PUT', 50, 2, '2026-10-01', '2026-11-20'),
            leg('BTO', 'STOCK', 50, 0, '2026-11-20', '', { quantity: 100, multiplier: 1 }),
            leg('STO', 'CALL', 52, 1, '2026-12-01', '2027-01-15')
        ])
        expect(outlook(wheel, 45)).toMatchObject({ breakEvens: [47], best: 500, worst: -4700, atPrice: -200, expiration: '2027-01-15' })
    })

    it('needs no expiration for shares alone', () => {
        const shares = trade('Wheel', [leg('BTO', 'STOCK', 50, 0, '2026-11-20', '', { quantity: 100, multiplier: 1 })])
        expect(outlook(shares, 45)).toMatchObject({ expiration: null, breakEvens: [50], best: 'unlimited', worst: -5000, atPrice: -500 })
    })

    it('finds a break-even that lies on a strike, and none for a trade that cannot reach zero', () => {
        const spread = (credit: number) => trade('Bull Put Spread', [leg('BTO', 'PUT', 300, 8, '2026-12-01', '2027-01-15'), leg('STO', 'PUT', 305, 8 + credit, '2026-12-01', '2027-01-15')])
        // A credit as large as the width of 5: zero at 300 and below. A credit of 6 leaves 100 at worst.
        expect(outlook(spread(5))).toMatchObject({ breakEvens: [300], best: 500, worst: 0 })
        expect(outlook(spread(6))).toMatchObject({ breakEvens: [], best: 600, worst: 100 })
    })

    it('gives only the worst case for several expirations', () => {
        // Calendar for a 300 debit.
        const calendar = trade('Calendar Call Spread', [leg('STO', 'CALL', 100, 2, '2026-12-01', '2027-01-15'), leg('BTO', 'CALL', 100, 5, '2026-12-01', '2027-03-19')])
        expect(outlook(calendar, 100)).toMatchObject({ severalExpirations: true, expiration: '2027-01-15', breakEvens: [], best: null, worst: -300, atPrice: null })
    })

    it('says nothing about a closed trade or an incomplete leg', () => {
        expect(app.getOpenPosition(trade('Long Call', [leg('BTO', 'CALL', 100, 4, '2026-12-01', '2027-02-19'), leg('STC', 'CALL', 100, 5, '2026-12-10', '2027-02-19')]))).toBeNull()
        expect(app.getOpenPosition(trade('Long Call', [leg('BTO', 'CALL', 0, 4, '2026-12-01', '2027-02-19')]))).toBeNull()
    })

    it('adds up several fills of one contract and works without a price', () => {
        const calls = trade('Long Call', [leg('BTO', 'CALL', 100, 4, '2026-12-01', '2027-02-19'), leg('BTO', 'CALL', 100, 2, '2026-12-02', '2027-02-19')])
        const result = outlook(calls)!
        expect(result.legs).toHaveLength(1)
        expect(result).toMatchObject({ legs: [{ net: 2 }], breakEvens: [103], atPrice: null })
    })
})
