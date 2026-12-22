import { describe, expect, test } from 'vitest'
import { daysBetweenIso, resolveTickerPrice, targetStatus, tradeQuoteFacts, type TradeQuoteLike } from '@calculations/market-facts'

test('the freshest usable price wins', () => {
    expect(resolveTickerPrice({ schwab: 101, finnhub: 100, snapshot: 99 })).toEqual({ value: 101, source: 'schwab' })
    expect(resolveTickerPrice({ schwab: 0, finnhub: '100.5', snapshot: 99 })).toEqual({ value: 100.5, source: 'finnhub' })
    expect(resolveTickerPrice({ schwab: null, finnhub: 'n/a', snapshot: 99 })).toEqual({ value: 99, source: 'snapshot' })
    expect(resolveTickerPrice({ schwab: '', finnhub: -1 })).toBeNull()
})

describe('facts from an option quote', () => {
    const NOW = Date.parse('2026-12-22T18:00:00Z')
    // Short spread worth -200: widths 0.10 and 0.05 on two contracts are 20 + 10 = 30 dollars, 15%.
    const quote: TradeQuoteLike = {
        netMark: -1.004, liquidationMark: -1.076, marketValue: -200, unrealizedPL: 49.999, capturedAt: '2026-12-22T17:45:00Z',
        legs: [{ bid: 1.5, ask: 1.6, quantity: -2, multiplier: 100 }, { bid: 0.5, ask: 0.55, quantity: 2, multiplier: 0 }]
    }
    test('worked example', () => {
        expect(tradeQuoteFacts(quote, NOW)).toEqual({ mark: -1, liquidationMark: -1.08, unrealizedPL: 50, spreadPct: 15, quoteAgeMin: 15 })
    })
    test('what the quote does not say stays unknown', () => {
        const partial = { ...quote, liquidationMark: null, unrealizedPL: null, capturedAt: '', legs: [{ bid: null, ask: 1, quantity: 1, multiplier: 100 }] }
        expect(tradeQuoteFacts(partial, NOW)).toEqual({ mark: -1, liquidationMark: null, unrealizedPL: null, spreadPct: null, quoteAgeMin: null })
        expect(tradeQuoteFacts({ ...quote, marketValue: null }, NOW)?.spreadPct).toBeNull()
        expect(tradeQuoteFacts({ ...quote, legs: [] }, NOW)?.spreadPct).toBeNull()
    })
    test('no quote, a failed one or one without a mark gives nothing', () => {
        expect([null, { ...quote, error: 'x' }, { ...quote, netMark: null }].map(value => tradeQuoteFacts(value, NOW))).toEqual([null, null, null])
    })
})

test.each([
    [105, 95, 100, 'up', { met: true, crossedToday: true, priceVsTargetPct: 5 }],
    [105, 101, 100, undefined, { met: true, crossedToday: false, priceVsTargetPct: 5 }],
    [100, null, 100, 'up', { met: true, crossedToday: false, priceVsTargetPct: 0 }],
    [95, 105, 100, 'down', { met: true, crossedToday: true, priceVsTargetPct: -5 }],
    [105, 95, 100, 'down', { met: false, crossedToday: false, priceVsTargetPct: 5 }],
    [1, 1, 0, 'up', { met: true, crossedToday: false, priceVsTargetPct: null }],
    [null, 95, 100, 'up', null], [105, 95, null, 'up', null], [105, 95, undefined, 'up', null]
] as const)('price %s, yesterday %s, target %s %s', (price, previous, target, direction, expected) => {
    expect(targetStatus(price, previous, target, direction)).toEqual(expected)
})

test('days between dates ignore clock changes', () => {
    expect(daysBetweenIso('2026-03-07', '2026-03-09')).toBe(2)
    expect(daysBetweenIso('2026-12-22', '2026-12-18')).toBe(-4)
})
