// Closing orders in an OFX file belong to the positions opened earlier, also when those are in the same file.
import { describe, expect, it } from 'vitest'
import { createContext, type TestContext } from './helpers/context'

type Order = [id: string, kind: 'STO' | 'BTC' | 'BTO' | 'STC' | 'BUY' | 'SELL' | 'SELLSHORT' | 'BUYTOCOVER', units: number, price: number, date: string, commission?: number]

const AGGREGATES = {
    STO: ['SELLOPT', 'INVSELL', '<OPTSELLTYPE>SELLTOOPEN</OPTSELLTYPE>'], STC: ['SELLOPT', 'INVSELL', '<OPTSELLTYPE>SELLTOCLOSE</OPTSELLTYPE>'],
    BTO: ['BUYOPT', 'INVBUY', '<OPTBUYTYPE>BUYTOOPEN</OPTBUYTYPE>'], BTC: ['BUYOPT', 'INVBUY', '<OPTBUYTYPE>BUYTOCLOSE</OPTBUYTYPE>'],
    BUY: ['BUYSTOCK', 'INVBUY', '<BUYTYPE>BUY</BUYTYPE>'], BUYTOCOVER: ['BUYSTOCK', 'INVBUY', '<BUYTYPE>BUYTOCOVER</BUYTYPE>'],
    SELL: ['SELLSTOCK', 'INVSELL', '<SELLTYPE>SELL</SELLTYPE>'], SELLSHORT: ['SELLSTOCK', 'INVSELL', '<SELLTYPE>SELLSHORT</SELLTYPE>']
}

function file(orders: Order[]): string {
    const rows = orders.map(([id, kind, units, price, date, commission = 0]) => {
        const [tag, side, type] = AGGREGATES[kind]
        const signed = side === 'INVSELL' ? -units : units
        const security = tag.endsWith('OPT') ? 'PUT50' : 'XYZ'
        return `<${tag}><${side}><INVTRAN><FITID>${id}</FITID><DTTRADE>${date}</DTTRADE></INVTRAN><SECID><UNIQUEID>${security}</UNIQUEID></SECID>`
            + `<UNITS>${signed}</UNITS><UNITPRICE>${price}</UNITPRICE><COMMISSION>${commission}</COMMISSION><TOTAL>0</TOTAL></${side}>${type}</${tag}>`
    })
    return `<OFX><INVTRANLIST>${rows.join('')}</INVTRANLIST><SECLIST>`
        + '<OPTINFO><SECINFO><SECID><UNIQUEID>PUT50</UNIQUEID></SECID><SECNAME>XYZ put</SECNAME><TICKER>XYZ   270219P00050000</TICKER></SECINFO></OPTINFO>'
        + '<STOCKINFO><SECINFO><SECID><UNIQUEID>XYZ</UNIQUEID></SECID><SECNAME>XYZ</SECNAME><TICKER>XYZ</TICKER></SECINFO></STOCKINFO></SECLIST></OFX>'
}

const read = (context: TestContext, orders: Order[]) => context.buildOfxImportPayload(context.parseOfx(file(orders)), { batchId: 'OFX-1' })

/** Imports the orders into an empty journal and returns the finished trades. */
function importOrders(orders: Order[]) {
    const context = createContext()
    const result = read(context, orders)
    context.stats(result.newTrades)
    return { trades: context.trades, result, context }
}

describe('OFX import', () => {
    it('closes an option sold and bought back in the same file: 200 - 50 - 2 fees = 148', () => {
        const { trades, result } = importOrders([['1', 'STO', 1, 2, '20261102100000', 1], ['2', 'BTC', 1, 0.5, '20261110100000', 1]])
        expect(trades).toHaveLength(1)
        expect(trades[0]).toMatchObject({ status: 'Closed', pl: 148, importReview: false })
        expect(result.stats).toMatchObject({ tradesCreated: 1, reviewTradesCreated: 0, matchedClosingLegs: 1, unmatchedClosingLegs: 0, legsAddedToNewTrades: 2 })
        expect(result.reviewTradeIds).toEqual([])
    })

    it('does not depend on the order of the rows', () => {
        const { trades } = importOrders([['2', 'BTC', 1, 0.5, '20261110'], ['1', 'STO', 1, 2, '20261102']])
        expect(trades).toHaveLength(1)
        expect(trades[0]).toMatchObject({ status: 'Closed', pl: 150 })
    })

    it('closes shares bought and sold in the same file: 100 x (55 - 50) = 500', () => {
        const { trades } = importOrders([['1', 'BUY', 100, 50, '20261102'], ['2', 'SELL', 100, 55, '20261110']])
        expect(trades).toHaveLength(1)
        expect(trades[0]).toMatchObject({ status: 'Closed', pl: 500 })
    })

    it('keeps a short sale and its cover apart from ordinary sales', () => {
        const { trades } = importOrders([['1', 'SELLSHORT', 100, 50, '20261102'], ['2', 'BUYTOCOVER', 100, 45, '20261110']])
        expect(trades).toHaveLength(1)
        expect(trades[0]).toMatchObject({ status: 'Closed', pl: 500 })
    })

    it('asks for a review of a sale of shares the file never bought', () => {
        const { trades } = importOrders([['1', 'SELL', 100, 55, '20261110']])
        expect(trades).toHaveLength(1)
        expect(trades[0]).toMatchObject({ importReview: true })
        expect(trades[0].legs[0].orderType).toBe('STC')
    })

    it('does not match a close to a position opened later', () => {
        const { result } = importOrders([['1', 'BTC', 1, 0.5, '20261102'], ['2', 'STO', 1, 2, '20261110']])
        expect(result.newTrades.map((trade: { importReview: boolean }) => trade.importReview)).toEqual([false, true])
    })

    it('spreads one close over two positions, oldest first, and counts its fee once', () => {
        const { result } = importOrders([
            ['1', 'STO', 1, 2, '20261102'], ['2', 'STO', 2, 3, '20261103'], ['3', 'BTC', 3, 0.5, '20261110', 3]
        ])
        const closes = result.newTrades.map((trade: { legs: { orderType: string; quantity: number; fees: number }[] }) =>
            trade.legs.filter(leg => leg.orderType === 'BTC').map(({ quantity, fees }) => ({ quantity, fees })))
        expect(closes).toEqual([[{ quantity: 1, fees: 1 }], [{ quantity: 2, fees: 2 }]])
    })

    it('sends only the part of a close without a position to review', () => {
        const { result } = importOrders([['1', 'STO', 1, 2, '20261102'], ['2', 'BTC', 3, 0.5, '20261110', 3]])
        const [opened, review] = result.newTrades
        expect(opened.legs[1]).toMatchObject({ orderType: 'BTC', quantity: 1, fees: 1 })
        expect(review).toMatchObject({ importReview: true, legs: [{ quantity: 2, fees: 2 }] })
        expect(result.stats).toMatchObject({ matchedClosingLegs: 1, unmatchedClosingLegs: 2 })
    })

    it('uses positions already in the journal first, and imports nothing twice', () => {
        const { context } = importOrders([['1', 'STO', 1, 2, '20261102']])
        const orders: Order[] = [['1', 'STO', 1, 2, '20261102'], ['2', 'STO', 1, 3, '20261105'], ['3', 'BTC', 1, 0.5, '20261110']]
        const result = read(context, orders)
        expect(result.updates.get(context.trades[0].id)).toMatchObject([{ orderType: 'BTC', quantity: 1 }])
        expect(result.newTrades).toMatchObject([{ legs: [{ orderType: 'STO', premium: 3 }] }])
        expect(result.stats.duplicateLegs).toBe(1)
    })

    it('makes one position of an order filled in two parts, and closes it with one order', () => {
        const { trades } = importOrders([['1', 'STO', 1, 2, '20261102'], ['2', 'STO', 2, 3, '20261102'], ['3', 'BTC', 3, 1, '20261110']])
        // 200 + 600 - 300 = 500
        expect(trades).toMatchObject([{ status: 'Closed', pl: 500, legsCount: 3 }])
    })

    it('leaves out an order without a quantity, and does nothing with an empty file', () => {
        const { result } = importOrders([['1', 'STO', 0, 2, '20261102']])
        expect(result.newTrades).toEqual([])
        const context = createContext()
        expect(context.buildOfxImportPayload({ transactions: [] })).toMatchObject({ newTrades: [], batchId: null, stats: { totalTransactions: 0 } })
    })
})
