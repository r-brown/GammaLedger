// @vitest-environment jsdom
// Calls sold on bought shares: one Covered Call, as long as the shares cover the calls.
import { describe, expect, it } from 'vitest'
import { createApp } from './helpers/app'

const RH = '"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"'
const row = (date: string, description: string, code: string, quantity: number, price: number) =>
    `"${date}","${date}","${date}","ABC","${description}","${code}","${quantity}","$${price}",""`
const buy = (date: string, quantity = 100, price = 100) => row(date, 'ABC Inc CUSIP: 000000000', 'Buy', quantity, price)
const sell = (date: string, quantity = 100, price = 104) => row(date, 'ABC Inc CUSIP: 000000000', 'Sell', quantity, price)
const call = (date: string, code = 'STO', price = 2, { quantity = 1, contract = '1/15/2027 Call $105.00' } = {}) => row(date, `ABC ${contract}`, code, quantity, price)

function importRows(app: ReturnType<typeof createApp>, ...rows: string[]) {
    const source = { fileName: 'rh.csv', sourceLabel: 'Robinhood' }
    app.applyRobinhoodImportResult(app.buildRobinhoodImportPayload(app.parseRobinhoodCsv([RH, ...rows].join('\n')), source), source)
    return app
}
const journal = (...rows: string[]) => importRows(createApp(), ...rows).trades
const names = (...rows: string[]) => journal(...rows).map((trade: { strategy: string }) => trade.strategy).sort()

describe('a call sold on bought shares', () => {
    it('is one Covered Call; at risk are 10,000 for the shares less the 200 received', () => {
        expect(journal(call('11/23/2026'), buy('11/20/2026'))).toMatchObject([{ ticker: 'ABC', strategy: 'Covered Call', maxRisk: 9800, legsCount: 2 }])
        expect(names(call('11/20/2026'), buy('11/20/2026'))).toEqual(['Covered Call'])
    })

    it('is the same from a Schwab file', () => {
        const app = createApp()
        const { newTrades } = app.buildRobinhoodImportPayload(app.parseSchwabCsv(`"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"11/23/2026","Sell to Open","ABC 01/15/2027 105.00 C","CALL ABC","1","$2.00","","$200.00"
"11/20/2026","Buy","ABC","ABC INC","100","$100.00","","-$10000.00"`), {})
        expect(newTrades).toMatchObject([{ strategy: 'Covered Call', legs: [{ type: 'STOCK' }, { type: 'CALL' }] }])
    })

    it('is closed with both: 200 - 50 for the call, 400 for the shares = 550', () => {
        expect(journal(sell('12/2/2026'), call('12/1/2026', 'BTC', 0.5), call('11/23/2026'), buy('11/20/2026')))
            .toMatchObject([{ strategy: 'Covered Call', status: 'Closed', pl: 550 }])
    })

    it('ends when the shares are called away: 200 + 500 = 700', () => {
        expect(journal(sell('1/15/2027', 100, 105), call('1/15/2027', 'OASGN', 0), call('11/23/2026'), buy('11/20/2026')))
            .toMatchObject([{ strategy: 'Covered Call', status: 'Closed', pl: 700 }])
    })

    it('stays open while the shares are held', () => {
        const [trade, ...others] = journal(call('12/1/2026', 'BTC', 0.5), call('11/23/2026'), buy('11/20/2026'))
        expect(others).toEqual([])
        expect(trade.status).not.toBe('Closed')
    })

    it('may be covered by several purchases: 5,000 + 5,050 - 200 = 9,850', () => {
        expect(journal(call('11/23/2026'), buy('11/20/2026', 50, 101), buy('11/19/2026', 50, 100))).toMatchObject([{ strategy: 'Covered Call', maxRisk: 9850, legsCount: 3 }])
    })

    it('may follow another call on the same shares', () => {
        const first = { contract: '11/20/2026 Call $105.00' }
        // The first one expired on 20 November; the next is sold after that.
        expect(journal(call('11/23/2026'), call('11/3/2026', 'STO', 1, first), buy('11/2/2026'))).toMatchObject([{ strategy: 'Covered Call', legsCount: 3 }])
        // Rolled on one day.
        expect(names(call('11/16/2026'), call('11/16/2026', 'BTC', 0.5, first), call('11/3/2026', 'STO', 1, first), buy('11/2/2026'))).toEqual(['Covered Call'])
    })

    it('takes the shares that are held, not those already sold', () => {
        const trades = journal(call('11/23/2026'), buy('11/20/2026', 100, 90), sell('11/10/2026'), buy('11/2/2026'))
        expect(trades.map((trade: { strategy: string; legsCount: number }) => [trade.strategy, trade.legsCount]).sort()).toEqual([['Covered Call', 2], ['Stock Purchase', 2]])
    })

    it('is known when the file comes again, and closed by a later file', () => {
        const app = importRows(createApp(), call('11/23/2026'), buy('11/20/2026'))
        importRows(app, call('11/23/2026'), buy('11/20/2026'))
        expect(app.trades).toHaveLength(1)
        importRows(app, sell('12/2/2026'), call('12/1/2026', 'BTC', 0.5))
        expect(app.trades).toMatchObject([{ strategy: 'Covered Call', status: 'Closed', pl: 550 }])
    })
})

describe('a call stays apart', () => {
    const apart = ['Short Call', 'Stock Purchase']
    it.each([
        ['with too few shares', [call('11/23/2026', 'STO', 2, { quantity: 2 }), buy('11/20/2026')]],
        ['with less than 100 shares', [call('11/23/2026'), buy('11/20/2026', 99)]],
        ['when it was sold before the shares were bought', [buy('11/23/2026'), call('11/20/2026')]],
        ['when the shares were sold before it ended', [sell('12/1/2026'), call('11/23/2026'), buy('11/20/2026')]]
    ])('%s', (_, rows) => expect(names(...rows)).toEqual(apart))

    it('with too few shares, also when it ends on the day it was sold', () => {
        const today = { contract: '11/20/2026 Call $105.00' }
        expect(names(call('11/20/2026', 'STO', 1, today), buy('11/2/2026', 50))).toEqual(apart)
        expect(names(sell('11/20/2026', 100, 105), call('11/20/2026', 'STO', 1, today), buy('11/2/2026'))).toEqual(['Covered Call'])
    })

    it('when another call already uses the shares', () => {
        expect(names(call('11/24/2026', 'STO', 1, { contract: '1/15/2027 Call $110.00' }), call('11/23/2026'), buy('11/20/2026'))).toEqual(['Covered Call', 'Short Call'])
    })

    it('when it is a bought call or a put', () => {
        expect(names(call('11/23/2026', 'BTO'), buy('11/20/2026'))).toEqual(['Long Call', 'Stock Purchase'])
        expect(names(call('11/23/2026', 'STO', 2, { contract: '1/15/2027 Put $95.00' }), buy('11/20/2026'))).toEqual(['Cash-Secured Put', 'Stock Purchase'])
    })
})
