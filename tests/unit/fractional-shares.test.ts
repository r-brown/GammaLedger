// Brokers book fractions of a share. A holding keeps them in its value, P&L, status and texts.
import { describe, expect, it } from 'vitest'
import { sharesText } from '../../src/trades/wheel'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const context = (quotes: Record<string, number> = { TST: 100 }) => createContext({ quotes })
const short = (orderType: 'STO' | 'BTC', price: number, quantity: number) => leg(orderType, 'STOCK', null, price, quantity, '')
const enriched = (legs: ReturnType<typeof shares>[], quote = 100) =>
    context({ TST: quote }).enrichTradeData(trade('Long Stock', legs)) as unknown as Record<string, unknown>

describe('fractions of a share', () => {
    it.each([1.5, 0.4])('values %s shares as that many, not as a whole number', quantity => {
        const result = enriched([shares('BTO', 100, quantity)], 110)
        // Bought at 100, quoted at 110: 10 a share.
        expect([result.shares, result.marketValue, result.unrealizedPL, result.pl])
            .toEqual([quantity, quantity * 110, quantity * 10, quantity * 10])
    })
    it.each([1.5, 0.4])('values %s shares sold short', quantity => {
        const result = enriched([short('STO', 100, quantity)], 110)
        expect([result.marketValue, result.unrealizedPL]).toEqual([-quantity * 110, -quantity * 10])
    })
    it('falls back to the price paid without a quote', () => {
        const result = context({}).enrichTradeData(trade('Long Stock', [shares('BTO', 100, 0.4)])) as unknown as Record<string, unknown>
        expect([result.marketValue, result.unrealizedPL]).toEqual([40, 0])
    })
    it('counts less than half a share as held', () => {
        const app = context()
        expect(app.getTradeOpenStockShares(trade('Long Stock', [shares('BTO', 100, 0.4)]))).toBe(0.4)
        expect(app.getTradeShortShares(trade('Long Stock', [short('STO', 100, 0.4)]))).toBe(0.4)
    })
    it('closes a trade whose fractions were all sold, despite floating-point noise', () => {
        const result = enriched([shares('BTO', 100, 0.1), shares('BTO', 100, 0.2), shares('STC', 110, 0.3)])
        expect([result.status, result.pl, result.shares]).toEqual(['Closed', 3, null])
    })
    it('names the fraction in a quantity text', () => {
        expect(context().buildStrikeDisplay(trade('Long Stock', [shares('BTO', 100, 1.5)]))).toBe('1.5 sh')
        expect([sharesText(100), sharesText(1234.5), sharesText(0.1 + 0.2)]).toEqual(['100', '1,234.5', '0.3'])
    })
})
