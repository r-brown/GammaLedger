import { describe, expect, test } from 'vitest'
import { createContext } from './helpers/context'
import { leg, trade } from './helpers/legs'

const short = (price: number, quantity = 100) => leg('STO', 'STOCK', null, price, quantity, '')
const cover = (price: number, quantity = 100) => leg('BTC', 'STOCK', null, price, quantity, '', '2026-12-14')
const coveredPut = () => trade('Covered Put', [short(100), leg('STO', 'PUT', 95, 2)], { id: 'cp' })

describe('shares sold short', () => {
    test('a covered put at the entry price has earned nothing yet', () => {
        const context = createContext({ quotes: { TST: 100 }, optionValues: { cp: -200 } })
        const stats = context.stats([coveredPut()])
        expect(context.trades[0]).toMatchObject({ status: 'Open', shares: null })
        expect(stats).toMatchObject({ closedTrades: 0, realizedPL: 0, unrealizedPL: 0, unrealizedQuoteCoverage: { marked: 1, total: 1 } })
    })

    test('the shares rise by 3: a loss of 300', () => {
        const context = createContext({ quotes: { TST: 103 }, optionValues: { cp: -200 } })
        expect(context.stats([coveredPut()]).unrealizedPL).toBe(-300)
    })

    test('without a share price the position counts as unpriced, at its entry price', () => {
        const stats = createContext({ optionValues: { cp: -200 } }).stats([coveredPut()])
        expect(stats).toMatchObject({ unrealizedPL: 0, unrealizedQuoteCoverage: { marked: 0, total: 1 } })
    })

    test('still open after the put has expired', () => {
        const context = createContext({ quotes: { TST: 98 } })
        const stats = context.stats([trade('Covered Put', [short(100), leg('STO', 'PUT', 95, 2, 1, '2026-12-18')])])
        expect(context.trades[0].status).toBe('Open')
        expect(stats).toMatchObject({ realizedPL: 200, unrealizedPL: 200 })
    })

    test('half bought back: half realized', () => {
        const stats = createContext({ quotes: { TST: 90 } }).stats([trade('Short Stock', [short(100), cover(95, 50)])])
        expect(stats).toMatchObject({ realizedPL: 250, unrealizedPL: 500 })
    })

    test('all bought back: closed', () => {
        const context = createContext()
        const stats = context.stats([trade('Short Stock', [short(100), cover(95)])])
        expect(context.trades[0].status).toBe('Closed')
        expect(stats).toMatchObject({ closedTrades: 1, realizedPL: 500, unrealizedPL: 0 })
    })

    test('a synthetic put returns its P&L on the most it can lose', () => {
        // Short 100 at 100, long call 100 for 3: at most 300 lost. Shares at 98: +200, call at cost.
        const context = createContext({ quotes: { TST: 98 } })
        context.stats([trade('Synthetic Put', [short(100), leg('BTO', 'CALL', 100, 3)])])
        expect(context.trades[0]).toMatchObject({ maxRisk: 300, pl: -100, roi: -33.33 })
    })
})
