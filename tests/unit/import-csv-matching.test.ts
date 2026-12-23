// Which position a closing order in a CSV file belongs to, and which part of its fee.
import { describe, expect, it } from 'vitest'
import { createContext } from './helpers/context'

const HEADER = '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"'
const PUT = '"XYZ 12/18/2026 50.00 P","PUT"'
type Leg = { orderType: string; quantity: number; fees: number }

function read(context: ReturnType<typeof createContext>, rows: string[]) {
    return context.buildRobinhoodImportPayload(context.parseSchwabCsv([HEADER, ...rows].join('\n')), {})
}
const closes = (legs: Leg[]) => legs.filter(leg => leg.orderType === 'BTC').map(({ quantity, fees }) => ({ quantity, fees }))

describe('closing orders in a CSV file', () => {
    it('counts the fee once when one close ends two positions: 200 + 600 - 150 - 3 = 647', () => {
        const context = createContext()
        const { newTrades } = read(context, [
            `"11/10/2026","Buy to Close",${PUT},"3","$0.50","$3.00","-$153.00"`,
            `"11/03/2026","Sell to Open",${PUT},"2","$3.00","","$600.00"`,
            `"11/02/2026","Sell to Open",${PUT},"1","$2.00","","$200.00"`
        ])
        expect(closes(newTrades.flatMap((trade: { legs: Leg[] }) => trade.legs))).toEqual([{ quantity: 1, fees: 1 }, { quantity: 2, fees: 2 }])
        expect(context.stats(newTrades).realizedPL).toBe(647)
    })

    it('shares the fee between a position in the journal and the rest sent to review', () => {
        const context = createContext()
        context.stats(read(context, [`"11/02/2026","Sell to Open",${PUT},"1","$2.00","","$200.00"`]).newTrades)
        const { updates, newTrades } = read(context, [`"11/10/2026","Buy to Close",${PUT},"3","$0.50","$3.00","-$153.00"`])
        expect(closes(updates.get(context.trades[0].id))).toEqual([{ quantity: 1, fees: 1 }])
        expect(closes(newTrades[0].legs)).toEqual([{ quantity: 2, fees: 2 }])
    })

    it('does not match a close to a position opened later', () => {
        const { newTrades } = read(createContext(), [
            `"11/10/2026","Sell to Open",${PUT},"1","$2.00","","$200.00"`,
            `"11/02/2026","Buy to Close",${PUT},"1","$0.50","","-$50.00"`
        ])
        expect(newTrades).toHaveLength(2)
        expect(newTrades.map((trade: { importReview: boolean }) => trade.importReview)).toEqual([false, true])
    })

    it('does not match orders that have no ticker', () => {
        const context = createContext()
        const order = { ticker: '', underlying: '', category: 'OPTION', optionType: 'PUT', strike: 50, expiration: '2026-12-18', multiplier: 100, quantity: 1, price: 1, fees: 0, groupKey: 'g' }
        const { newTrades } = context.buildRobinhoodImportPayload({ transactions: [
            { ...order, externalId: 'a', orderType: 'STO', tradeDate: '2026-11-02' }, { ...order, externalId: 'b', orderType: 'BTC', tradeDate: '2026-11-10', strike: 60 }
        ] }, {})
        expect(newTrades.map((trade: { ticker: string; importReview: boolean }) => [trade.ticker, trade.importReview])).toEqual([['', false], ['UNKNOWN', true]])
    })

    it('imports into a journal with a trade that has no ticker', () => {
        const context = createContext()
        context.stats([{ id: 'old', strategy: 'Long Put', legs: [{ id: 'l', orderType: 'BTO', type: 'PUT', quantity: 1, strike: 50, premium: 1, executionDate: '2026-11-02', importSource: 'Schwab' }] }])
        expect(read(context, [`"11/02/2026","Sell to Open",${PUT},"1","$2.00","","$200.00"`]).newTrades).toHaveLength(1)
    })
})
