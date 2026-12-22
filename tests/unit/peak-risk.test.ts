// @ts-nocheck — ported unchanged from scripts/check-peak-risk.mjs
import assert from 'node:assert/strict'
import { test } from 'vitest'
// capital at risk of a finished, rolled option trade
//
// Rule under test: at every fill date the trade could still lose
//   −(cash booked so far + worst expiration payoff of the open contracts),
// and the trade is sized by the peak of that over its life. For one cycle this is
// the textbook max loss (width − credit, strike − credit); across rolls it counts
// buyback debits and overlapping cycles, and a same-day roll replaces the position.

// leg(order, type, strike, price, qty, expiration, executed); fees 0 unless given.
const leg = (orderType, type, strike, price, quantity, expirationDate, executionDate, fees = 0) => {
    const action = orderType.startsWith('S') ? 'SELL' : 'BUY'
    return {
        type, strike, expirationDate, executionDate, quantity, multiplier: 100, action,
        isOpening: orderType.endsWith('O'),
        cashFlow: (action === 'SELL' ? 1 : -1) * price * 100 * quantity - fees
    }
}
const NOW = new Date('2026-11-29T12:00:00Z')

test('one bull put spread: width − credit', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'PUT', 100, 2, 1, '2026-09-18', '2026-08-03'),
        leg('BTO', 'PUT', 95, 0.5, 1, '2026-09-18', '2026-08-03')
    ], NOW)
    assert.deepEqual(r, { maxLoss: 350, cycles: 1, finished: true, adjusted: false })
})

test('fees add to the loss', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'PUT', 100, 2, 1, '2026-09-18', '2026-08-03', 0.65),
        leg('BTO', 'PUT', 95, 0.5, 1, '2026-09-18', '2026-08-03', 0.65)
    ], NOW)
    assert.equal(r.maxLoss, 351.3)
})

test('rolled credit spread: a losing roll raises the risk by the buyback debit', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    // Aug: 5-wide for 1.50 → risk 350. Sep: buy back for 3.00, re-sell for 2.50 →
    // cash so far 150 − 300 + 250 = 100, so risk 500 − 100 = 400. Oct: closed for 0.50.
    const r = computePeakRisk([
        leg('STO', 'PUT', 100, 2, 1, '2026-09-18', '2026-08-03'), leg('BTO', 'PUT', 95, 0.5, 1, '2026-09-18', '2026-08-03'),
        leg('BTC', 'PUT', 100, 3.5, 1, '2026-09-18', '2026-09-10'), leg('STC', 'PUT', 95, 0.5, 1, '2026-09-18', '2026-09-10'),
        leg('STO', 'PUT', 100, 3.5, 1, '2026-10-16', '2026-09-10'), leg('BTO', 'PUT', 95, 1, 1, '2026-10-16', '2026-09-10'),
        leg('BTC', 'PUT', 100, 0.6, 1, '2026-10-16', '2026-10-09'), leg('STC', 'PUT', 95, 0.1, 1, '2026-10-16', '2026-10-09')
    ], NOW)
    assert.deepEqual(r, { maxLoss: 400, cycles: 2, finished: true, adjusted: true })
})

test('cash-secured put rolled down and out: sized by one put, not the sum of every roll', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    // 100P for 2 → 9,800. Roll to 95P: cash 200 − 300 + 350 = 250 → 9,250.
    // Roll to 90P: cash 250 − 300 + 350 = 300 → 8,700. Peak 9,800.
    const r = computePeakRisk([
        leg('STO', 'PUT', 100, 2, 1, '2026-09-18', '2026-08-21'),
        leg('BTC', 'PUT', 100, 3, 1, '2026-09-18', '2026-09-01'), leg('STO', 'PUT', 95, 3.5, 1, '2026-10-16', '2026-09-01'),
        leg('BTC', 'PUT', 95, 3, 1, '2026-10-16', '2026-10-01'), leg('STO', 'PUT', 90, 3.5, 1, '2026-11-20', '2026-10-01'),
        leg('BTC', 'PUT', 90, 0.5, 1, '2026-11-20', '2026-11-02')
    ], NOW)
    assert.deepEqual(r, { maxLoss: 9800, cycles: 3, finished: true, adjusted: true })
})

test('cycles held at the same time add up', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    // Two puts open together on Sep 1: 100×100 + 90×100 − (200 + 150) = 18,650.
    const r = computePeakRisk([
        leg('STO', 'PUT', 100, 2, 1, '2026-09-18', '2026-08-21'),
        leg('STO', 'PUT', 90, 1.5, 1, '2026-10-16', '2026-09-01'),
        leg('BTC', 'PUT', 100, 0.1, 1, '2026-09-18', '2026-09-10'),
        leg('BTC', 'PUT', 90, 0.1, 1, '2026-10-16', '2026-10-01')
    ], NOW)
    assert.equal(r.maxLoss, 18650)
})

test('a contract that expired before the next fill no longer counts', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    // Sep 100P expires worthless; Oct 90P sold after it → 9,000 − (200 + 150) = 8,650; peak 9,800.
    const r = computePeakRisk([
        leg('STO', 'PUT', 100, 2, 1, '2026-09-18', '2026-08-21'),
        leg('STO', 'PUT', 90, 1.5, 1, '2026-10-16', '2026-09-21')
    ], NOW)
    assert.deepEqual(r, { maxLoss: 9800, cycles: 2, finished: true, adjusted: true })
})

test('a naked short call at any point makes the risk unlimited', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'CALL', 100, 2, 1, '2026-09-18', '2026-08-21'),
        leg('BTC', 'CALL', 100, 3, 1, '2026-09-18', '2026-09-01'), leg('STO', 'CALL', 105, 3.5, 1, '2026-10-16', '2026-09-01'),
        leg('BTC', 'CALL', 105, 0.2, 1, '2026-10-16', '2026-10-01')
    ], NOW)
    assert.equal(r.maxLoss, 'unlimited')
})

test('calendar: the long option at intrinsic value, so the debit is the risk', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'CALL', 100, 2, 1, '2026-09-18', '2026-08-21'),
        leg('BTO', 'CALL', 100, 3.5, 1, '2026-10-16', '2026-08-21'),
        leg('STC', 'CALL', 100, 2.5, 1, '2026-10-16', '2026-09-21')
    ], NOW)
    assert.deepEqual(r, { maxLoss: 150, cycles: 2, finished: true, adjusted: false })
})

test('reverse calendar: a long that expires first does not cover the short, so risk is unlimited', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'CALL', 60, 1.4, 1, '2025-03-21', '2025-03-03'),
        leg('BTO', 'CALL', 60, 1, 1, '2025-03-14', '2025-03-03'),
        leg('BTC', 'CALL', 60, 3.2, 1, '2025-03-21', '2025-03-13'),
        leg('STC', 'CALL', 60, 3, 1, '2025-03-14', '2025-03-13')
    ], NOW)
    assert.equal(r.maxLoss, 'unlimited')
})

test('PMCC: a short call left to expire is gone when the next one is sold that day', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    // Long 40C (18.00) + short 70C (2.00): debit 1,600, risk 1,600.
    // Sep 19: the 70C expires, the 62C is sold the same day → one short, not two.
    const r = computePeakRisk([
        leg('STO', 'CALL', 70, 2, 1, '2025-09-19', '2025-08-04'),
        leg('BTO', 'CALL', 40, 18, 1, '2027-06-17', '2025-08-04'),
        leg('STO', 'CALL', 62, 1.1, 1, '2025-10-17', '2025-09-19'),
        leg('BTC', 'CALL', 62, 0.2, 1, '2025-10-17', '2025-10-03'),
        leg('STC', 'CALL', 40, 1.5, 1, '2027-06-17', '2026-03-06')
    ], NOW)
    // Counting both shorts would read unlimited. Peak is the entry debit; the
    // final loss (200 − 1800 + 110 − 20 + 150 = −1,360) is smaller.
    assert.deepEqual(r, { maxLoss: 1600, cycles: 3, finished: true, adjusted: true })
})

test('0DTE: a contract opened on its expiration day still counts that day', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'PUT', 410, 0.2, 2, '2025-07-09', '2025-07-09'),
        leg('BTO', 'PUT', 405, 0.05, 2, '2025-07-09', '2025-07-09'),
        leg('STO', 'PUT', 400, 1, 1, '2025-07-25', '2025-07-08')
    ], NOW)
    // Jul 8: 40,000 − 100 = 39,900. Jul 9: + two 5-wide spreads for 0.15 → 39,900 − 30 + 1,000 = 40,870.
    assert.equal(r.maxLoss, 40870)
})

test('a live contract means the trade is not finished', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'PUT', 100, 2, 1, '2026-11-20', '2026-10-21'),
        leg('BTC', 'PUT', 100, 3, 1, '2026-11-20', '2026-11-10'), leg('STO', 'PUT', 95, 3.5, 1, '2026-12-18', '2026-11-10')
    ], NOW)
    assert.equal(r.finished, false)
})

test('legs without an execution date cannot be replayed', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    assert.equal(computePeakRisk([leg('STO', 'PUT', 100, 2, 1, '2026-09-18', '')], NOW), null)
})

test('same-day round trips are sized by the position held during the day', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const day = (date, closeShort, closeLong) => [
        leg('STO', 'PUT', 100, 2, 1, date, date), leg('BTO', 'PUT', 95, 0.5, 1, date, date),
        leg('BTC', 'PUT', 100, closeShort, 1, date, date), leg('STC', 'PUT', 95, closeLong, 1, date, date)
    ]
    // Day 1: 500 − 150 = 350. Day 2: 500 − (120 booked + 150) = 230. Peak 350.
    const r = computePeakRisk([...day('2026-09-01', 0.4, 0.1), ...day('2026-09-02', 3.5, 0.7)], NOW)
    assert.deepEqual(r, { maxLoss: 350, cycles: 2, finished: true, adjusted: true })
})

test('a large same-day trade before a small swing trade sets the peak', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'PUT', 500, 3, 1, '2026-09-18', '2026-09-01'), leg('BTC', 'PUT', 500, 1, 1, '2026-09-18', '2026-09-01'),
        leg('STO', 'PUT', 20, 0.5, 1, '2026-10-16', '2026-09-10'), leg('BTC', 'PUT', 20, 0.1, 1, '2026-10-16', '2026-09-20')
    ], NOW)
    assert.equal(r.maxLoss, 49700)
})

test('a same-day trade is not stacked on another expiration opened later that day', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    // Round trip in the 500P, then a 20P kept: the day peaks at 49,700, not 49,700 + 1,950.
    const r = computePeakRisk([
        leg('STO', 'PUT', 500, 3, 1, '2026-09-18', '2026-09-01'), leg('BTC', 'PUT', 500, 3, 1, '2026-09-18', '2026-09-01'),
        leg('STO', 'PUT', 20, 0.5, 1, '2026-10-16', '2026-09-01'), leg('BTC', 'PUT', 20, 0.1, 1, '2026-10-16', '2026-09-20')
    ], NOW)
    assert.equal(r.maxLoss, 49700)
})

test('buying back part of the short on expiration day keeps the long that covers the rest', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'PUT', 100, 2, 2, '2026-09-18', '2026-08-03'), leg('BTO', 'PUT', 95, 0.5, 2, '2026-09-18', '2026-08-03'),
        leg('BTC', 'PUT', 100, 0.05, 1, '2026-09-18', '2026-09-18'),
        leg('STO', 'PUT', 100, 2, 1, '2026-10-16', '2026-09-21'), leg('BTO', 'PUT', 95, 0.5, 1, '2026-10-16', '2026-09-21')
    ], NOW)
    assert.equal(r.maxLoss, 700)
})

test('a roll within one expiration counts as adjusted and is sized by its peak', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([
        leg('STO', 'PUT', 100, 2, 1, '2026-09-18', '2026-08-21'), leg('BTO', 'PUT', 95, 0.5, 1, '2026-09-18', '2026-08-21'),
        leg('BTC', 'PUT', 100, 3.5, 1, '2026-09-18', '2026-09-01'), leg('STC', 'PUT', 95, 1.5, 1, '2026-09-18', '2026-09-01'),
        leg('STO', 'PUT', 90, 2, 1, '2026-09-18', '2026-09-01'), leg('BTO', 'PUT', 85, 0.5, 1, '2026-09-18', '2026-09-01'),
        leg('BTC', 'PUT', 90, 0.1, 1, '2026-09-18', '2026-09-10'), leg('STC', 'PUT', 85, 0.05, 1, '2026-09-18', '2026-09-10')
    ], NOW)
    assert.deepEqual(r, { maxLoss: 400, cycles: 1, finished: true, adjusted: true })
})

const at = (time, fill) => ({ ...fill, executionTimestamp: `2026-09-01T${time}-04:00` })
const spreadAt = (open, close) => [
    at(open, leg('STO', 'PUT', 100, 2, 1, '2026-09-01', '2026-09-01')), at(open, leg('BTO', 'PUT', 95, 0.5, 1, '2026-09-01', '2026-09-01')),
    at(close, leg('BTC', 'PUT', 100, 2, 1, '2026-09-01', '2026-09-01')), at(close, leg('STC', 'PUT', 95, 0.5, 1, '2026-09-01', '2026-09-01'))
]

test('timed round trips of one expiration on one day are not stacked', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const r = computePeakRisk([...spreadAt('09:35:00', '10:00:00'), ...spreadAt('11:00:00', '12:00:00')], NOW)
    assert.deepEqual(r, { maxLoss: 350, cycles: 1, finished: true, adjusted: true })
})

test('timed positions held at the same time still add up', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const [a, b] = [spreadAt('09:35:00', '12:00:00'), spreadAt('11:00:00', '12:00:00')]
    assert.equal(computePeakRisk([...a, ...b], NOW).maxLoss, 700)
})

test('fills of one order a few seconds apart are one position', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const legs = spreadAt('09:35:00', '10:00:00')
    legs[1] = at('09:35:04', legs[1])
    legs[3] = at('10:00:03', legs[3])
    // Closing the long 3 seconds after the short must not read as a naked short in between.
    assert.equal(computePeakRisk(legs, NOW).maxLoss, 350)
})

test('without a time on every fill, same-day trades are still added up as a bound', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const legs = [...spreadAt('09:35:00', '10:00:00'), ...spreadAt('11:00:00', '12:00:00')]
    delete legs[0].executionTimestamp
    assert.equal(computePeakRisk(legs, NOW).maxLoss, 700)
})

test('a fill time from another date (the date was edited) is not used for ordering', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const legs = [...spreadAt('09:35:00', '10:00:00'), ...spreadAt('11:00:00', '12:00:00')]
        .map(l => ({ ...l, executionTimestamp: l.executionTimestamp.replace('2026-09-01', '2026-08-15') }))
    assert.equal(computePeakRisk(legs, NOW).maxLoss, 700)
})

test('timed: an untraded contract expiring that day does not stack on its replacement', async () => {
    const { computePeakRisk } = await import('../../src/calculations/peak-risk')
    const fill = (time, l) => ({ ...l, executionTimestamp: `2025-09-19T${time}-04:00` })
    // Long 40C; the 70C expires Sep 19. That day a 62C is sold and a 55P traded in and out.
    const r = computePeakRisk([
        leg('STO', 'CALL', 70, 2, 1, '2025-09-19', '2025-08-04'), leg('BTO', 'CALL', 40, 18, 1, '2027-06-17', '2025-08-04'),
        fill('10:00:00', leg('STO', 'CALL', 62, 1, 1, '2025-10-17', '2025-09-19')),
        fill('11:00:00', leg('STO', 'PUT', 55, 1, 1, '2025-10-17', '2025-09-19')),
        fill('12:00:00', leg('BTC', 'PUT', 55, 1, 1, '2025-10-17', '2025-09-19'))
    ], NOW)
    assert.notEqual(r.maxLoss, 'unlimited')
})
