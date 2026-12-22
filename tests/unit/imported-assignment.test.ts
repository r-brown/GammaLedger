import { describe, expect, test } from 'vitest'
import { matchCalledAwayCalls } from '@trades/assignment'
import type { NormalizedLeg } from '@types-gl/leg'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

// A wheel: put 100 sold for 3 and assigned, call 105 sold for 2, shares called away.
// Result 300 + 200 + 500 = 1000. Most at risk: 100 shares at 100 less the 300 = 9700.
const SCHWAB = `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"12/18/2026","Sell","ABC","ABC INC","100","$105.00","","$10500.00"
"12/18/2026","Assigned","ABC 12/18/2026 105.00 C","CALL ABC","1","","",""
"11/23/2026","Sell to Open","ABC 12/18/2026 105.00 C","CALL ABC","1","$2.00","","$200.00"
"11/20/2026","Buy","ABC","ABC INC","100","$100.00","","-$10000.00"
"11/20/2026","Assigned","ABC 11/20/2026 100.00 P","PUT ABC","1","","",""
"11/02/2026","Sell to Open","ABC 11/20/2026 100.00 P","PUT ABC","1","$3.00","","$300.00"`

const ROBINHOOD = `"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"
"12/18/2026","12/18/2026","12/21/2026","ABC","ABC Inc CUSIP: 000000000","Sell","100","$105.00","$10,500.00"
"12/18/2026","12/18/2026","12/18/2026","ABC","ABC 12/18/2026 Call $105.00","OASGN","1","",""
"11/23/2026","11/23/2026","11/24/2026","ABC","ABC 12/18/2026 Call $105.00","STO","1","$2.00","$200.00"
"11/20/2026","11/20/2026","11/23/2026","ABC","ABC Inc CUSIP: 000000000","Buy","100","$100.00","($10,000.00)"
"11/20/2026","11/20/2026","11/20/2026","ABC","ABC 11/20/2026 Put $100.00","OASGN","1","",""
"11/02/2026","11/02/2026","11/03/2026","ABC","ABC 11/20/2026 Put $100.00","STO","1","$3.00","$300.00"`

describe('a wheel imported from a broker file', () => {
    for (const [broker, parser, file] of [['Schwab', 'parseSchwabCsv', SCHWAB], ['Robinhood', 'parseRobinhoodCsv', ROBINHOOD]] as const) {
        test(`${broker}: closed, 1000 earned on 9700`, () => {
            const context = createContext()
            const { newTrades } = context.buildRobinhoodImportPayload(context[parser](file), {})
            expect(newTrades).toHaveLength(1)
            const stats = context.stats(newTrades)
            expect(context.trades[0]).toMatchObject({ status: 'Closed', pl: 1000, maxRisk: 9700, roi: 10.31 })
            expect(stats).toMatchObject({ realizedPL: 1000, unlimitedRiskClosedTrades: 0 })
        })
    }

    test('an assigned call buys back the short call; the import id stays the same', () => {
        const { transactions } = createContext().parseSchwabCsv(SCHWAB)
        const assigned = transactions.find((tx: { isAssignment?: boolean; optionType?: string }) => tx.isAssignment && tx.optionType === 'CALL')
        expect(assigned).toMatchObject({ orderType: 'BTC', price: 0 })
        // Repeat imports are recognized by this id, so it must match files imported before.
        expect(assigned.externalId).toBe('SCHWAB-2026-12-18-ABC-CALL-105-STC-2')
    })
})

describe('files saved with the assigned call as a sale', () => {
    const assignedCall = (date: string, quantity = 1) => leg('STC', 'CALL', 105, 0, quantity, undefined, date, { isAssignment: true })

    test('assigned early: closed, nothing open, no warning', () => {
        const stats = createContext()
        const result = stats.stats([trade('Wheel', [
            shares('BTO', 100, 100), leg('STO', 'CALL', 105, 2), assignedCall('2026-12-14'), shares('STC', 105, 100, '2026-12-14')
        ])])
        expect(stats.trades[0]).toMatchObject({ status: 'Closed', pl: 700, maxRisk: 9800 })
        expect(result).toMatchObject({ realizedPL: 700, realizationAnomalies: { orphanCloseGroups: 0 } })
    })

    test('the sale of the shares is missing: the premium is earned, the shares are still held', () => {
        const context = createContext({ quotes: { TST: 100 } })
        const stats = context.stats([trade('Wheel', [shares('BTO', 100, 100), leg('STO', 'CALL', 105, 2), assignedCall('2026-12-14')])])
        expect(stats).toMatchObject({ realizedPL: 200, unrealizedPL: 0, pendingPremium: 0 })
    })

    test('a long call sold for money is still a sale', () => {
        const context = createContext()
        expect(context.getNormalizedLegOrderType({ type: 'CALL', orderType: 'STC', premium: 3, isAssignment: true })).toBe('STC')
        expect(context.getNormalizedLegOrderType({ type: 'CALL', orderType: 'STC', premium: 0 })).toBe('STC')
    })

    test('one of two calls assigned: its share sale does not end the other one too', () => {
        const keyOf = (entry: NormalizedLeg) => `${entry.type}|${entry.strike}`
        const legs = [shares('BTO', 100, 200), leg('STO', 'CALL', 105, 2, 2),
            leg('BTC', 'CALL', 105, 0, 1, undefined, '2026-12-14', { isAssignment: true }), shares('STC', 105, 100, '2026-12-14')]
        expect([...matchCalledAwayCalls(legs, keyOf).contracts]).toEqual([])
        const both = [...legs, shares('STC', 105, 100, '2026-12-15')]
        expect([...matchCalledAwayCalls(both, keyOf).contracts]).toEqual([['CALL|105', 1]])
    })
})

test('Robinhood: a share sale is a sale, flagged only when the row says it was an assignment', () => {
    const row = (description: string) => createContext().parseRobinhoodCsv(
        `"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"
"12/14/2026","12/14/2026","12/15/2026","ABC","${description}","Sell","100","$108.00","$10,800.00"`).transactions[0]
    const market = row('ABC Inc CUSIP: 000000000')
    expect(market).toMatchObject({ orderType: 'STC', tag: 'SELLSTOCK', memo: '' })
    expect(market.isAssignment).toBeUndefined()
    expect(row('ABC Inc CUSIP: 000000000 1 ABC Options Assigned')).toMatchObject({ orderType: 'STC', isAssignment: true })
})
