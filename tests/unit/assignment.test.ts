// @ts-nocheck — ported unchanged from scripts/check-assignment.mjs
import assert from 'node:assert/strict'
import { test } from 'vitest'
// put assignment math: which puts were assigned, the
// price of the delivered shares, the date the put P&L is realized, and the Greeks
// inputs once a put is gone
//
// Rules under test (OCC put assignment): the writer buys 100 shares per contract at
// the strike; the short put ends on the assignment date, which is never later than
// its expiration; an assigned put has no Greeks.

let seq = 0
const leg = (orderType, type, strike, premium, quantity, expirationDate, executionDate) => ({
    id: `L${++seq}`, orderType, type, quantity,
    multiplier: type === 'STOCK' ? 1 : 100,
    executionDate, expirationDate: type === 'STOCK' ? '' : expirationDate,
    strike, premium, fees: 0, underlyingPrice: null
})
const keyOf = (l) => `${l.type}|${Number.isFinite(Number(l.strike)) ? Number(l.strike).toFixed(4) : 'NA'}|${l.expirationDate || ''}|${l.multiplier}`
const stockOf = (legs) => legs.find(l => l.type === 'STOCK')

// A put rolled out a month, then assigned early; the shares are recorded at $0.
const early = () => [
    leg('BTO', 'PUT', 100, 1.8, 1, '2026-04-17', '2026-03-04'),
    leg('STO', 'PUT', 105, 2.6, 1, '2026-04-17', '2026-03-04'),
    leg('BTC', 'PUT', 105, 9.5, 1, '2026-04-17', '2026-03-27'),
    leg('STC', 'PUT', 100, 7.2, 1, '2026-04-17', '2026-03-27'),
    leg('STO', 'PUT', 105, 11.4, 1, '2026-05-15', '2026-03-27'),
    leg('BTO', 'STOCK', 0, 0, 100, '', '2026-04-11'),
    leg('STO', 'CALL', 100, 1.25, 1, '2026-06-18', '2026-04-15')
]
// A put assigned at its expiration, shares recorded the same day at $0.
const atExpiry = () => [
    leg('STO', 'PUT', 40, 2.1, 1, '2026-02-20', '2026-01-07'),
    leg('STO', 'PUT', 40, 1.3, 1, '2026-03-20', '2026-02-04'),
    leg('BTC', 'PUT', 40, 0.9, 1, '2026-02-20', '2026-02-04'),
    leg('BTO', 'STOCK', 0, 0, 100, '', '2026-03-20'),
    leg('STO', 'CALL', 40, 0.45, 1, '2026-06-18', '2026-04-08')
]

test('early assignment: the open May 105 put is the one assigned, on the booking date', async () => {
    const { matchAssignments } = await import('../../src/trades/assignment')
    const result = matchAssignments(early(), keyOf)
    assert.deepEqual([...result.contracts], [['PUT|105.0000|2026-05-15|100', 1]])
    assert.equal(result.dates.get('PUT|105.0000|2026-05-15|100'), '2026-04-11')
})

test('assignment shares without a price are bought at the assigned put strike', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    for (const [legs, strike] of [[early(), 105], [atExpiry(), 40]]) {
        const { legs: priced, unpriced } = priceAssignmentShares(legs, keyOf)
        assert.equal(unpriced, 0)
        assert.equal(stockOf(priced).premium, strike)
        assert.equal(stockOf(priced).strike, strike)
        assert.equal(stockOf(legs).premium, 0, 'input legs are not mutated')
    }
})

test('two puts assigned into one purchase: price is the contract-weighted strike', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const legs = [
        leg('STO', 'PUT', 100, 2, 1, '2026-10-16', '2026-09-01'),
        leg('STO', 'PUT', 90, 1, 3, '2026-10-16', '2026-09-01'),
        leg('BTO', 'STOCK', null, 0, 400, '', '2026-10-16')
    ]
    const { legs: priced, unpriced } = priceAssignmentShares(legs, keyOf)
    assert.equal(unpriced, 0)
    assert.equal(stockOf(priced).premium, (100 * 1 + 90 * 3) / 4)
})

test('a $0 buyback booked with the shares counts at its own strike', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const legs = [
        leg('STO', 'PUT', 50, 1, 1, '2026-10-16', '2026-09-01'),
        leg('BTC', 'PUT', 50, 0, 1, '2026-10-16', '2026-10-16'),
        leg('BTO', 'STOCK', 0, 0, 100, '', '2026-10-19')
    ]
    const { legs: priced, unpriced } = priceAssignmentShares(legs, keyOf)
    assert.equal(unpriced, 0)
    assert.equal(stockOf(priced).premium, 50)
})

test('shares no assigned put explains are never priced, only counted', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const noPut = [leg('STO', 'CALL', 30, 1, 1, '2026-12-18', '2026-11-01'), leg('BTO', 'STOCK', 0, 0, 100, '', '2026-11-02')]
    const tooMany = [leg('STO', 'PUT', 30, 1, 1, '2026-12-18', '2026-11-01'), leg('BTO', 'STOCK', 0, 0, 200, '', '2026-11-02')]
    for (const legs of [noPut, tooMany]) {
        const { legs: out, unpriced } = priceAssignmentShares(legs, keyOf)
        assert.equal(unpriced, 1)
        assert.equal(stockOf(out).premium, 0)
    }
})

test('a share leg that already has a price is left alone', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const legs = [leg('STO', 'PUT', 30, 1, 1, '2026-12-18', '2026-11-01'), leg('BTO', 'STOCK', null, 29.5, 100, '', '2026-11-02')]
    const { legs: out, unpriced } = priceAssignmentShares(legs, keyOf)
    assert.equal(unpriced, 0)
    assert.equal(stockOf(out).premium, 29.5)
    assert.equal(stockOf(out).strike, null)
})

// Minimal context for summarizeLegRealization: legs are already normalized here.
const realizationContext = (now) => ({
    currentDate: new Date(now),
    isClosedStatus: (s) => ['closed', 'expired'].includes(String(s || '').toLowerCase()),
    summarizeLegs: (legs) => ({ legs }),
    getNormalizedLegOrderType: (l) => l.orderType,
    buildLegLifecycleKey: keyOf,
    calculateLegCashFlow: (l) => {
        const price = l.type === 'STOCK' && !l.premium ? Number(l.strike) || 0 : Math.abs(l.premium)
        return (l.orderType.startsWith('S') ? 1 : -1) * price * l.multiplier * l.quantity - l.fees
    },
    parseDateValue: (v) => (v ? new Date(v) : null)
})

test('early-assigned put P&L lands on the assignment date, never in the future', async () => {
    const { summarizeLegRealization } = await import('../../src/calculations/leg-realization')
    const trade = { status: 'Open', legs: early(), lifecycleMeta: { hasAssignmentEvent: true } }
    const result = summarizeLegRealization.call(realizationContext('2026-04-20T12:00:00Z'), trade)
    assert.equal(result.realizedByDate.get('2026-04-11'), 1140)
    assert.ok([...result.realizedByDate.keys()].every(d => d <= '2026-04-20'), JSON.stringify([...result.realizedByDate]))
})

test('assignment at expiration booked the next business day stays on the expiration date', async () => {
    const { summarizeLegRealization } = await import('../../src/calculations/leg-realization')
    const legs = [leg('STO', 'PUT', 40, 1.5, 1, '2026-10-16', '2026-09-15'), leg('BTO', 'STOCK', 40, 0, 100, '', '2026-10-19')]
    const trade = { status: 'Assigned', legs, lifecycleMeta: { hasAssignmentEvent: true } }
    const result = summarizeLegRealization.call(realizationContext('2026-10-20T12:00:00Z'), trade)
    assert.deepEqual([...result.realizedByDate], [['2026-10-16', 150]])
})

test('Greeks inputs: an assigned put is gone, shares and the covered call remain', async () => {
    const { tradeToNetLegInputs } = await import('../../src/ui/dashboard/portfolio-greeks')
    const { computeNetOpenLegs } = await import('../../src/calculations/net-open-legs')
    const context = {
        summarizeLegs: (legs) => ({ legs }),
        getLegOrderDescriptor: (l) => ({ action: l.orderType.startsWith('S') ? 'SELL' : 'BUY', side: l.orderType.endsWith('O') ? 'OPEN' : 'CLOSE' }),
        buildLegLifecycleKey: keyOf
    }
    const net = computeNetOpenLegs(tradeToNetLegInputs.call(context, { legs: early() }))
        .map(l => `${l.type} ${l.strike ?? ''} ${l.expirationDate} ${l.netQuantity}`).sort()
    assert.deepEqual(net, ['CALL 100 2026-06-18 -1', 'STOCK 0  100'])
})

// Re-runs the matcher on the priced legs: pricing must never change who was assigned.
const matched = async (legs) => {
    const { matchAssignments } = await import('../../src/trades/assignment')
    return [...matchAssignments(legs, keyOf).contracts].map(([k, n]) => `${k.split('|')[1]} x${n}`).sort()
}

test('weighted price: the assigned puts stay assigned after pricing, in either price field', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const legs = [
        leg('STO', 'PUT', 100, 2, 1, '2026-10-16', '2026-09-01'),
        leg('STO', 'PUT', 90, 1, 3, '2026-10-16', '2026-09-01'),
        leg('BTO', 'STOCK', 0, 0, 400, '', '2026-10-16')
    ]
    const priced = priceAssignmentShares(legs, keyOf).legs
    assert.deepEqual(await matched(priced), ['100.0000 x1', '90.0000 x3'])
    // The leg form saves the price in premium and clears the strike.
    const resaved = priced.map(l => (l.type === 'STOCK' ? { ...l, strike: null } : l))
    assert.deepEqual(await matched(resaved), ['100.0000 x1', '90.0000 x3'])
})

test('weighted price with a $0 buyback stays matched after pricing', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const legs = [
        leg('STO', 'PUT', 100, 2, 1, '2026-10-16', '2026-09-01'),
        leg('STO', 'PUT', 90, 1, 1, '2026-10-16', '2026-09-01'),
        leg('BTC', 'PUT', 100, 0, 1, '2026-10-16', '2026-10-16'),
        leg('BTO', 'STOCK', 0, 0, 200, '', '2026-10-16')
    ]
    const priced = priceAssignmentShares(legs, keyOf).legs
    assert.equal(stockOf(priced).premium, 95)
    assert.deepEqual(await matched(priced), ['90.0000 x1'])
})

test('a premium-only purchase and a later $0 purchase are both matched and priced', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const legs = [
        leg('STO', 'PUT', 50, 2, 1, '2026-10-16', '2026-09-01'),
        leg('BTO', 'STOCK', null, 50, 100, '', '2026-10-16'),
        leg('STO', 'PUT', 45, 1, 1, '2026-11-20', '2026-10-19'),
        leg('BTO', 'STOCK', 0, 0, 100, '', '2026-11-20')
    ]
    const result = priceAssignmentShares(legs, keyOf)
    assert.equal(result.unpriced, 0)
    assert.deepEqual(await matched(result.legs), ['45.0000 x1', '50.0000 x1'])
})

test('a $0 purchase beside a strike-priced one is priced', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const legs = [
        leg('STO', 'PUT', 50, 2, 1, '2026-10-16', '2026-09-01'),
        leg('BTO', 'STOCK', 50, 0, 100, '', '2026-10-16'),
        leg('STO', 'PUT', 45, 1, 1, '2026-11-20', '2026-10-19'),
        leg('BTO', 'STOCK', 0, 0, 100, '', '2026-11-20')
    ]
    const result = priceAssignmentShares(legs, keyOf)
    assert.equal(result.unpriced, 0)
    assert.deepEqual(await matched(result.legs), ['45.0000 x1', '50.0000 x1'])
})

test('shares bought on the market at another price assign no put', async () => {
    const legs = [
        leg('STO', 'PUT', 90, 1, 1, '2026-12-18', '2026-10-01'),
        leg('BTO', 'STOCK', null, 101, 100, '', '2026-11-02')
    ]
    assert.deepEqual(await matched(legs), [])
})

test('a put sold the same day as the purchase is not assigned, unless it expires that day', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    for (const price of [0, 90]) {
        const buyWrite = [leg('BTO', 'STOCK', 0, price, 100, '', '2026-11-02'), leg('STO', 'PUT', 90, 1, 1, '2026-12-18', '2026-11-02')]
        assert.deepEqual(await matched(buyWrite), [], `price ${price}`)
        assert.equal(stockOf(priceAssignmentShares(buyWrite, keyOf).legs).premium, price)
    }
    const zeroDte = [leg('STO', 'PUT', 90, 1, 1, '2026-11-02', '2026-11-02'), leg('BTO', 'STOCK', 0, 0, 100, '', '2026-11-02')]
    assert.equal(stockOf(priceAssignmentShares(zeroDte, keyOf).legs).premium, 90)
})

test('two candidate strikes for fewer shares: nothing is assigned or priced', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const legs = [
        leg('STO', 'PUT', 90, 1, 1, '2026-10-16', '2026-09-01'),
        leg('STO', 'PUT', 100, 3, 1, '2026-10-16', '2026-09-01'),
        leg('BTO', 'STOCK', 0, 0, 100, '', '2026-10-16')
    ]
    assert.deepEqual(await matched(legs), [])
    assert.equal(priceAssignmentShares(legs, keyOf).unpriced, 1)
})

test('a put that expired months before an unpriced purchase does not price it', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const legs = [leg('STO', 'PUT', 60, 2, 1, '2026-03-20', '2026-02-02'), leg('BTO', 'STOCK', 0, 0, 100, '', '2026-10-05')]
    assert.deepEqual(await matched(legs), [])
    assert.equal(priceAssignmentShares(legs, keyOf).unpriced, 1)
})

test('the entered share price picks the assigned put, not the nearest expiration', async () => {
    const legs = [
        leg('STO', 'PUT', 90, 1, 1, '2026-11-20', '2026-10-01'),
        leg('STO', 'PUT', 100, 3, 1, '2026-12-18', '2026-10-01'),
        leg('BTO', 'STOCK', null, 100, 100, '', '2026-11-05')
    ]
    assert.deepEqual(await matched(legs), ['100.0000 x1'])
})

test('after a partial assignment, a later buyback is not booked before it happens', async () => {
    const { summarizeLegRealization } = await import('../../src/calculations/leg-realization')
    const legs = [
        leg('STO', 'PUT', 100, 2, 2, '2026-12-18', '2026-09-01'),
        leg('BTO', 'STOCK', 100, 0, 100, '', '2026-10-01'),
        leg('BTC', 'PUT', 100, 6, 1, '2026-12-18', '2026-11-02')
    ]
    const trade = { status: 'Assigned', legs, lifecycleMeta: { hasAssignmentEvent: true } }
    const result = summarizeLegRealization.call(realizationContext('2026-11-29T12:00:00Z'), trade)
    // The assigned contract keeps its 200 on the assignment date; the other cost 600 - 200.
    assert.deepEqual([...result.realizedByDate].sort(), [['2026-10-01', 200], ['2026-11-02', -400]])
})

test('a same-day sale and buyback of one contract does not hide the put sold earlier', async () => {
    const legs = [
        leg('STO', 'PUT', 90, 1, 1, '2026-12-18', '2026-10-01'),
        leg('STO', 'PUT', 90, 2, 1, '2026-12-18', '2026-11-02'),
        leg('BTC', 'PUT', 90, 2.5, 1, '2026-12-18', '2026-11-02'),
        leg('BTO', 'STOCK', null, 90, 100, '', '2026-11-02')
    ]
    assert.deepEqual(await matched(legs), ['90.0000 x1'])
})

test('an inferred price follows a corrected put strike', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const priced = priceAssignmentShares(early(), keyOf).legs
    assert.equal(stockOf(priced).priceInferred, true)
    const corrected = priced.map(l => (l.type === 'PUT' && l.expirationDate === '2026-05-15' ? { ...l, strike: 110 } : l))
    assert.equal(stockOf(priceAssignmentShares(corrected, keyOf).legs).premium, 110)
})

test('an inferred price is dropped when the puts no longer establish it', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const priced = priceAssignmentShares(early(), keyOf).legs
    const result = priceAssignmentShares(priced.filter(l => !(l.type === 'PUT' && l.expirationDate === '2026-05-15')), keyOf)
    assert.equal(result.unpriced, 1)
    assert.equal(stockOf(result.legs).premium, 0)
    assert.equal(stockOf(result.legs).strike, null)
    assert.ok(!stockOf(result.legs).priceInferred)
})

test('saving writes an inferred price back as unpriced', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const { buildLegStorageSnapshot } = await import('../../src/database/persist')
    const saved = buildLegStorageSnapshot(stockOf(priceAssignmentShares(early(), keyOf).legs))
    assert.equal(saved.premium, 0)
    assert.equal(saved.strike, null)
    assert.ok(!('priceInferred' in saved) && !('priceAssumed' in saved))
    assert.equal(buildLegStorageSnapshot(leg('BTO', 'STOCK', null, 105, 100, '', '2026-04-11')).premium, 105)
})

test('a price taken from an early-assigned put with no other evidence is marked assumed', async () => {
    const { priceAssignmentShares } = await import('../../src/trades/assignment')
    const assumed = legs => stockOf(priceAssignmentShares(legs, keyOf).legs).priceAssumed
    assert.equal(assumed(early()), true, 'early, nothing but an open put')
    assert.equal(assumed(atExpiry()), false, 'booked at expiration')
    assert.equal(assumed(early().map(l => (l.type === 'STOCK' ? { ...l, isAssignment: true } : l))), false, 'flagged as assignment')
    assert.equal(assumed([...early(), leg('BTC', 'PUT', 105, 0, 1, '2026-05-15', '2026-04-11')]), false, '$0 buyback booked')
})

test('fewer shares than puts at one strike: only the covered contract is assigned, the nearest expiration first', async () => {
    const { matchAssignments } = await import('../../src/trades/assignment')
    const legs = [leg('STO', 'PUT', 50, 1, 1, '2026-06-19', '2026-05-01'), leg('STO', 'PUT', 50, 2, 1, '2026-07-17', '2026-05-01'), leg('BTO', 'STOCK', 50, 0, 100, '', '2026-06-19')]
    assert.deepEqual([...matchAssignments(legs, keyOf).contracts], [[keyOf(legs[0]), 1]])
})

test('one position assigned in two steps ends on the later day', async () => {
    const { matchAssignments, matchCalledAwayCalls } = await import('../../src/trades/assignment')
    const put = leg('STO', 'PUT', 50, 1, 3, '2026-06-19', '2026-05-01')
    const bought = matchAssignments([put, leg('BTO', 'STOCK', 50, 0, 100, '', '2026-06-10'), leg('BTO', 'STOCK', 50, 0, 200, '', '2026-06-12')], keyOf)
    assert.deepEqual([...bought.contracts], [[keyOf(put), 3]])
    assert.deepEqual([...bought.dates], [[keyOf(put), '2026-06-12']])
    const call = leg('STO', 'CALL', 55, 1, 3, '2026-06-19', '2026-05-01')
    const sold = matchCalledAwayCalls([call, leg('STC', 'STOCK', 55, 0, 100, '', '2026-06-10'), leg('STC', 'STOCK', 55, 0, 250, '', '2026-06-12')], keyOf)
    assert.deepEqual([...sold.contracts], [[keyOf(call), 3]], '50 shares do not deliver a contract')
    assert.deepEqual([...sold.dates], [[keyOf(call), '2026-06-12']])
})

test('shares booked without a date still end the put, at its expiration', async () => {
    const { matchAssignments } = await import('../../src/trades/assignment')
    const put = leg('STO', 'PUT', 50, 1, 1, '2026-06-19', '2026-05-01')
    const { contracts, dates } = matchAssignments([put, leg('BTO', 'STOCK', 50, 0, 100, '', '')], keyOf)
    assert.deepEqual([...contracts], [[keyOf(put), 1]])
    assert.equal(dates.size, 0)
})
