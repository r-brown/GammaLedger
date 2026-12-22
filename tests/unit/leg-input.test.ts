import { describe, expect, test } from 'vitest'
import { createContext } from './helpers/context'
import { EXPIRATION, leg, shares, trade } from './helpers/legs'

describe('legs saved with action and side instead of an order type', () => {
    const raw = (action: string, side: string, premium: number, executionDate: string) => ({
        type: 'PUT', strike: 100, quantity: 1, premium, action, side, executionDate, expirationDate: EXPIRATION
    })

    test.each([
        ['BUY', 'OPEN', 'BTO'], ['SELL', 'OPEN', 'STO'], ['BUY', 'CLOSE', 'BTC'], ['SELL', 'CLOSE', 'STC'],
        ['sell', 'closing', 'STC'], ['SHORT', '', 'STO'], ['SELL', 'ROLL', 'STO'], ['BUY', 'Rolled', 'BTO'], ['STC', 'STC', 'STC']
    ])('%s %s is %s', (action, side, order) => {
        const context = createContext()
        expect(context.normalizeLeg(raw(action, side, 1, '2026-12-01')).orderType).toBe(order)
        expect(context.getNormalizedLegOrderType(raw(action, side, 1, '2026-12-01'))).toBe(order)
    })

    test('a sold and bought back put is closed with its profit', () => {
        const closed = createContext().enrichTradeData(trade('Cash-Secured Put', [
            raw('SELL', 'OPEN', 2, '2026-12-01'), raw('BUY', 'CLOSE', 0.5, '2026-12-10')
        ] as never))
        expect(closed.status).toBe('Closed')
        expect(closed.pl).toBe(150)
    })
})

test.each([
    ['BTO', 'BTO'], ['sell to open', 'STO'], ['BUY TO CLOSE', 'BTC'], ['Sell to Close', 'STC'],
    ['BUY', 'BTO'], ['SELL', 'STO'], ['Buy Close', 'BTC'], ['Sold (close)', 'STC'], ['', 'BTO'], ['?', 'BTO']
])('order type %s reads as %s', (text, order) => {
    expect(createContext().normalizeLegOrderType(text)).toBe(order)
})

describe('strike shown for a trade', () => {
    test('shares have no strike, so a protective put shows the strike of its put', () => {
        const protective = createContext().enrichTradeData(trade('Protective Put', [
            shares('BTO', 100, 100), leg('BTO', 'PUT', 95, 2)
        ]))
        expect(protective.strikePrice).toBe(95)
        expect(protective.activeStrikePrice).toBe(95)
    })

    test('shares alone show no strike', () => {
        const stock = createContext().enrichTradeData(trade('Long Stock', [shares('BTO', 100, 100)]))
        expect(stock.strikePrice).toBeNull()
        expect(stock.activeStrikePrice).toBeNull()
        expect(stock.displayStrike).toBe('100 sh')
    })
})

test.each([
    ['schwab', 1], ['finnhub', 1], ['snapshot', 1], ['none', 0]
])('shares priced by %s: %i position marked to market', (source, marked) => {
    const context = createContext({ quotes: source === 'finnhub' ? { TST: 105 } : {} })
    if (source === 'schwab') context.schwab.quoteCache.set('TST', { price: 105 })
    const stats = context.stats([trade('Wheel', [
        leg('STO', 'PUT', 100, 2, 1, '2026-12-18'), shares('BTO', 100, 100, '2026-12-18', { isAssignment: true })
    ], source === 'snapshot' ? { marketPriceSnapshot: 105 } : {})])
    expect(stats.unrealizedQuoteCoverage).toMatchObject({ marked, total: 1 })
    expect(stats.unrealizedPL).toBe(marked ? 500 : 0)
})
