import { describe, expect, test } from 'vitest'
import { evaluateAttention, type AttentionInput } from '@calculations/attention'

const row = (extra: Partial<AttentionInput>): AttentionInput => ({
    tradeId: 't', ticker: 'TST', strategy: 'Cash-Secured Put', dte: null, shortStrike: null, flavor: null, spot: null,
    isShortPremium: true, netCredit: null, unrealizedPL: null, ...extra
})
const found = (extra: Partial<AttentionInput>) =>
    (evaluateAttention([row(extra)])[0]?.findings ?? []).map(({ severity, reason }) => [severity, reason])

test.each([
    [0, [[3, 'expires today']]], [2, [[3, 'expires in 2d']]], [3, [[2, 'expires in 3d']]], [7, [[2, 'expires in 7d']]],
    [8, [[1, 'past the 21-DTE management point (8 DTE)']]], [21, [[1, 'past the 21-DTE management point (21 DTE)']]], [22, []], [-1, []]
])('short option with %i days left', (dte, expected) => {
    expect(found({ dte })).toEqual(expected)
})

test('a long option has no 21-DTE rule and can simply be sold or left to expire', () => {
    expect(found({ dte: 15, isShortPremium: false })).toEqual([])
    const advice = (isShortPremium: boolean) => evaluateAttention([row({ dte: 1, isShortPremium })])[0].findings[0].action
    expect(advice(false)).toMatch(/sell to close or let it expire/)
    expect(advice(true)).toMatch(/pin risk/)
})

describe('price against the short strike', () => {
    test.each([
        ['put', 97.5, [[3, 'short 100P ITM by $2.50']]], ['call', 102.5, [[3, 'short 100C ITM by $2.50']]],
        ['put', 102, [[2, 'spot within 2% of short 100P']]], ['call', 98, [[2, 'spot within 2% of short 100C']]],
        ['put', 102.01, []], ['call', 97.99, []], ['put', 0, []]
    ] as const)('short 100 %s, stock at %d', (flavor, spot, expected) => {
        expect(found({ shortStrike: 100, flavor, spot })).toEqual(expected)
    })
    test('the way out differs for calls and puts', () => {
        const action = (flavor: 'call' | 'put', spot: number) =>
            evaluateAttention([row({ shortStrike: 100, flavor, spot })])[0].findings[0].action
        expect(action('put', 95)).toMatch(/down and out/)
        expect(action('call', 105)).toMatch(/up and out/)
    })
})

test.each([[74, []], [75, [[1, '75% of max profit — take-profit candidate']]], [120, [[1, '100% of max profit — take-profit candidate']]], [151, []], [-10, []]])(
    '%i earned of 100 credit', (unrealizedPL, expected) => {
        expect(found({ netCredit: 100, unrealizedPL })).toEqual(expected)
    })

test.each([
    [0, 30, [[2, 'earnings 2027-01-20 (today), before expiry']]], [7, 30, [[2, 'earnings 2027-01-20 (in 7d), before expiry']]],
    [8, 30, [[1, 'earnings 2027-01-20 (in 8d), before expiry']]], [31, 30, []], [40, null, [[1, 'earnings 2027-01-20 (in 40d), before expiry']]], [-1, 30, []]
])('earnings in %i days, %s days to expiration', (daysAway, dte, expected) => {
    expect(found({ dte, earnings: { date: '2027-01-20', daysAway } })).toEqual(expected)
})

test('wide quotes and uncovered shares', () => {
    expect(found({ spreadPct: 10 })).toEqual([])
    expect(found({ spreadPct: 12.5 })).toEqual([[1, "bid/ask 12.5% of the position's value"]])
    expect(found({ uncoveredShares: true })).toEqual([[1, 'shares without a covered call']])
})

test('most urgent first, then the nearest expiration, trades without findings left out', () => {
    const items = evaluateAttention([
        row({ tradeId: 'none', dte: 60 }), row({ tradeId: 'undated', uncoveredShares: true }), row({ tradeId: 'manage', dte: 20 }),
        row({ tradeId: 'tested', dte: 20, shortStrike: 100, flavor: 'put', spot: 90 }), row({ tradeId: 'today', dte: 0 })
    ])
    expect(items.map(item => item.tradeId)).toEqual(['today', 'tested', 'manage', 'undated'])
    expect(items[1].reasons).toEqual(['short 100P ITM by $10.00', 'past the 21-DTE management point (20 DTE)'])
})
