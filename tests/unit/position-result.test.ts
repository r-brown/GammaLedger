// The P&L shown for one open position. Expected values are worked out by hand in the comments.
import { describe, expect, it } from 'vitest'
import { positionResult } from '@calculations/position-result'
import { createContext, type ContextOptions } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const resultOf = (item: Record<string, unknown>, price: number | null, options: ContextOptions = {}) => {
    const context = createContext(options)
    return positionResult.call(context as never, context.enrichTradeData(item), price)
}
/** Put 100 sold for 2.00, open until February. */
const put = () => trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 2, 1, '2027-02-19')], { id: 'PUT', ticker: 'AAA' })

describe('positionResult', () => {
    it('uses the price of the option when there is one', () => {
        // Sold for 200, buying it back costs 150.
        expect(resultOf(put(), 104, { optionValues: { PUT: -150 } })).toEqual({ amount: 50, basis: 'market' })
    })

    it('otherwise tells what the trade ends with if the share price stays', () => {
        // Above the strike the whole 200 is kept; at 97 it is 200 - 300.
        expect(resultOf(put(), 104)).toEqual({ amount: 200, basis: 'expiration' })
        expect(resultOf(put(), 97)).toEqual({ amount: -100, basis: 'expiration' })
    })

    it('says nothing without a price, or when two expirations make it unknown', () => {
        expect(resultOf(put(), null)).toBeNull()
        const calendar = trade('Calendar Call Spread', [leg('STO', 'CALL', 100, 2, 1, '2027-01-15'), leg('BTO', 'CALL', 100, 4, 1, '2027-02-19')], { id: 'CAL', ticker: 'AAA' })
        expect(resultOf(calendar, 100)).toBeNull()
    })

    it('includes what the trade has already realized', () => {
        // Bought 200 at 100, sold 100 at 110: 1,000 realized. The other 100 are worth 105: 500 more.
        const halfSold = trade('Wheel', [shares('BTO', 100, 200), shares('STC', 110, 100, '2026-12-10')], { id: 'HALF', ticker: 'AAA' })
        expect(resultOf(halfSold, 105, { quotes: { AAA: 105 } })).toEqual({ amount: 1500, basis: 'market' })
    })
})
