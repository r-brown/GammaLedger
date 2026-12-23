// Which orders of a CSV file end up in the same trade when the file does not hold the whole story.
import { describe, expect, it } from 'vitest'
import { createContext } from './helpers/context'

const HEADER = '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"'
type Leg = { orderType: string; type: string; quantity: number }
type Trade = { ticker: string; strategy: string; status: string; importReview: boolean; legs: Leg[] }

function read(rows: string[]) {
    const context = createContext()
    const { newTrades, stats } = context.buildRobinhoodImportPayload(context.parseSchwabCsv([HEADER, ...rows].join('\n')), {})
    const trades = (newTrades as Trade[]).map(({ ticker, strategy, status, importReview, legs }) =>
        ({ ticker, strategy, status, importReview, legs: legs.map(leg => `${leg.orderType} ${leg.quantity} ${leg.type}`) }))
    return { trades, stats }
}
const option = (date: string, action: string, contract: string, quantity = 1, price = '$1.00') =>
    `"${date}","${action}","${contract}","OPTION","${quantity}","${price}","",""`
const PUT_50 = 'XYZ 12/18/2026 50.00 P'
const ASSIGNED_PUT = '"11/20/2026","Assigned","XYZ 11/20/2026 50.00 P","PUT XYZ","1","","",""'
const ASSIGNED_SHARES = '"11/20/2026","Buy","XYZ","XYZ INC","100","$50.00","","-$5000.00"'

describe('an assigned put that was sold before the file starts', () => {
    it('joins the shares it became instead of going to review', () => {
        const { trades, stats } = read([ASSIGNED_SHARES, ASSIGNED_PUT])
        expect(trades).toEqual([{ ticker: 'XYZ', strategy: 'Wheel', status: 'Assigned', importReview: false, legs: ['BTO 100 STOCK', 'BTC 1 PUT'] }])
        expect(stats).toMatchObject({ matchedClosingLegs: 1, unmatchedClosingLegs: 0, reviewTradesCreated: 0, totalTradesCreated: 1 })
    })

    it('goes to review when the shares are missing too', () => {
        const { trades, stats } = read([ASSIGNED_PUT])
        expect(trades).toEqual([{ ticker: 'XYZ', strategy: 'Import Review', status: 'Closed', importReview: true, legs: ['BTC 1 PUT'] }])
        expect(stats).toMatchObject({ matchedClosingLegs: 0, unmatchedClosingLegs: 1, reviewTradesCreated: 1, reviewLegs: 1 })
    })
})

describe('calls sold on assigned shares', () => {
    it('join the shares; other tickers stay apart', () => {
        const { trades, stats } = read([
            option('11/23/2026', 'Sell to Open', 'XYZ 12/18/2026 55.00 C'),
            option('11/23/2026', 'Sell to Open', 'ABC 12/18/2026 55.00 C'),
            ASSIGNED_SHARES,
            ASSIGNED_PUT
        ])
        expect(trades).toEqual([
            { ticker: 'ABC', strategy: 'Short Call', status: 'Open', importReview: false, legs: ['STO 1 CALL'] },
            { ticker: 'XYZ', strategy: 'Wheel', status: 'Assigned', importReview: false, legs: ['BTO 100 STOCK', 'BTC 1 PUT', 'STO 1 CALL'] }
        ])
        expect(stats.totalTradesCreated).toBe(2)
    })

    it('stay apart when the position is so unusual that it goes to review', () => {
        const fills = ['11/23/2026', '11/24/2026', '11/25/2026', '11/27/2026', '11/30/2026'].map(date => option(date, 'Sell to Open', 'XYZ 12/18/2026 55.00 C'))
        const { trades } = read([...fills, ASSIGNED_SHARES, ASSIGNED_PUT])
        expect(trades.map(({ importReview, legs }) => [importReview, legs.length]).sort()).toEqual([[false, 2], [true, 5]])
    })
})

describe('a roll whose old contract was opened before the file starts', () => {
    const newPut = option('11/10/2026', 'Sell to Open', PUT_50)

    it('is one trade: the old contract bought back, the new one open', () => {
        const { trades, stats } = read([newPut, option('11/10/2026', 'Buy to Close', 'XYZ 11/20/2026 48.00 P')])
        expect(trades).toEqual([{ ticker: 'XYZ', strategy: 'Cash-Secured Put', status: 'Rolling', importReview: false, legs: ['STO 1 PUT', 'BTC 1 PUT'] }])
        expect(stats).toMatchObject({ matchedClosingLegs: 1, unmatchedClosingLegs: 0, totalTradesCreated: 1 })
    })

    it.each([
        ['on another day', option('11/09/2026', 'Buy to Close', 'XYZ 11/20/2026 48.00 P')],
        ['of the other option type', option('11/10/2026', 'Buy to Close', 'XYZ 11/20/2026 48.00 C')],
        ['of another ticker', option('11/10/2026', 'Buy to Close', 'ABC 11/20/2026 48.00 P')]
    ])('is no roll when the buy-back is %s', (_, close) => {
        const { trades, stats } = read([newPut, close])
        expect(trades.map(({ status, importReview }) => [status, importReview])).toEqual([['Open', false], ['Closed', true]])
        expect(stats).toMatchObject({ matchedClosingLegs: 0, unmatchedClosingLegs: 1 })
    })
})
