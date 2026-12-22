import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { matchLots, type LotFill } from '@calculations/lots'

const NOW = new Date('2026-12-22T18:00:00Z')
type Order = LotFill['order']

/** Cash follows from the price unless a fee is given. */
function fill(order: Order, quantity: number, price: number, date: string, over: Partial<LotFill> & { fees?: number; multiplier?: number } = {}): LotFill {
    const { fees = 0, multiplier = 100, ...rest } = over
    const sign = order.startsWith('S') ? 1 : -1
    return { key: 'P100', type: 'PUT', order, quantity, cash: sign * quantity * price * multiplier - fees, date, expiration: '2027-02-19', ...rest }
}
const stock = (order: Order, quantity: number, price: number, date: string) =>
    fill(order, quantity, price, date, { key: 'STOCK', type: 'STOCK', expiration: '', multiplier: 1 })
const total = (items: { amount?: number; cash?: number }[]) => items.reduce((sum, item) => sum + (item.amount ?? item.cash ?? 0), 0)
const run = (fills: LotFill[], endings: Parameters<typeof matchLots>[1] = [], closedOn?: string) => matchLots(fills, endings, { now: NOW, closedOn })

describe('first in, first out', () => {
    test('half of ten puts bought back', () => {
        const { realized, open } = run([fill('STO', 10, 3, '2026-12-01'), fill('BTC', 5, 1, '2026-12-10')])
        expect(realized).toMatchObject([{ quantity: 5, amount: 1000, date: '2026-12-10', kind: 'closed' }])
        expect(open).toMatchObject([{ side: 'short', quantity: 5, cash: 1500, date: '2026-12-01' }])
    })

    test('the oldest contract is closed first', () => {
        const { realized, open } = run([fill('STO', 1, 3, '2026-12-01'), fill('STO', 1, 5, '2026-12-05'), fill('BTC', 1, 2, '2026-12-10')])
        expect(total(realized)).toBe(100)
        expect(total(open)).toBe(500)
    })

    test('half of the shares sold', () => {
        const { realized, open } = run([stock('BTO', 200, 100, '2026-12-01'), stock('STC', 100, 110, '2026-12-10')])
        expect(total(realized)).toBe(1000)
        expect(open).toMatchObject([{ side: 'long', quantity: 100, cash: -10000 }])
    })

    test('fees follow the contracts they were paid for', () => {
        const { realized, open } = run([fill('STO', 10, 3, '2026-12-01', { fees: 6.5 }), fill('BTC', 5, 1, '2026-12-10')])
        expect(total(realized)).toBeCloseTo(1000 - 3.25)
        expect(total(open)).toBeCloseTo(1500 - 3.25)
    })
})

describe('contracts that end without a closing fill', () => {
    test('expired: realized on the expiration date', () => {
        const { realized, open } = run([fill('STO', 1, 3, '2026-12-01', { expiration: '2026-12-18' })])
        expect(realized).toMatchObject([{ amount: 300, date: '2026-12-18', kind: 'expired' }])
        expect(open).toEqual([])
    })

    test('assigned: premium realized on the assignment date', () => {
        const { realized, open } = run([fill('STO', 2, 3, '2026-12-01')], [{ key: 'P100', side: 'short', quantity: 1, date: '2026-12-11', kind: 'assigned' }])
        expect(realized).toMatchObject([{ quantity: 1, amount: 300, date: '2026-12-11', kind: 'assigned' }])
        expect(total(open)).toBe(300)
    })

    test('a closed trade realizes the rest on its close date', () => {
        const { realized, open } = run([fill('STO', 1, 3, '2026-12-01')], [], '2026-12-15')
        expect(realized).toMatchObject([{ amount: 300, date: '2026-12-15', kind: 'swept' }])
        expect(open).toEqual([])
    })
})

describe('untidy records', () => {
    const fills = [
        fill('STO', 2, 3, '2026-12-01'), fill('STO', 1, 5, '2026-12-05'),
        fill('BTC', 1, 2, '2026-12-07'), fill('BTC', 1, 1, '2026-12-09')
    ]

    test('the order of the records does not matter', async () => {
        const expected = run(fills)
        await fc.assert(fc.property(fc.shuffledSubarray(fills, { minLength: fills.length }), shuffled => {
            expect(run(shuffled)).toEqual(expected)
        }))
    })

    test('same day without times: opened before closed', () => {
        const { realized, open } = run([fill('BTC', 1, 1, '2026-12-01'), fill('STO', 1, 3, '2026-12-01')])
        expect(realized).toMatchObject([{ amount: 200, kind: 'closed' }])
        expect(open).toEqual([])
    })

    test('same day with times: in time order', () => {
        const { realized } = run([
            fill('STO', 1, 3, '2026-12-01'),
            fill('STO', 1, 9, '2026-12-02', { time: '2026-12-02T16:00:00Z' }),
            fill('BTC', 1, 1, '2026-12-02', { time: '2026-12-02T15:00:00Z' })
        ])
        expect(total(realized)).toBe(200)
    })

    test('a close without a date, or dated too early, still closes its contract', () => {
        for (const date of ['', '2026-11-20']) {
            const { realized, open } = run([fill('STO', 1, 3, '2026-12-01'), fill('BTC', 1, 1, date)])
            expect(realized).toMatchObject([{ amount: 200, date: '2026-12-01', kind: 'closed' }])
            expect(open).toEqual([])
        }
    })

    test('closing more than was opened: the extra is realized and marked', () => {
        const { realized, open } = run([fill('STO', 2, 3, '2026-12-01'), fill('BTC', 3, 1, '2026-12-10')])
        expect(realized).toMatchObject([{ quantity: 2, amount: 400, kind: 'closed' }, { quantity: 1, amount: -100, kind: 'orphan' }])
        expect(open).toEqual([])
    })

    test('long and short fills of one contract are kept apart', () => {
        const { realized, open } = run([fill('BTO', 1, 4, '2026-12-01'), fill('STO', 1, 3, '2026-12-02'), fill('BTC', 1, 1, '2026-12-03')])
        expect(total(realized)).toBe(200)
        expect(open).toMatchObject([{ side: 'long', quantity: 1, cash: -400 }])
    })

    test('empty and zero-quantity records', () => {
        expect(run([])).toEqual({ realized: [], open: [] })
        expect(run([fill('BTC', 0, 1, '2026-12-01', { fees: 5 })]).realized).toMatchObject([{ amount: -5, quantity: 0 }])
    })
})

test('no cash is lost or invented, for random fills', async () => {
    const random = fc.record({
        order: fc.constantFrom<Order>('BTO', 'STO', 'BTC', 'STC'),
        quantity: fc.integer({ min: 1, max: 9 }),
        cents: fc.integer({ min: 0, max: 2000 }),
        fees: fc.integer({ min: 0, max: 500 }),
        date: fc.integer({ min: 1, max: 21 }).map(day => `2026-12-${String(day).padStart(2, '0')}`),
        contract: fc.constantFrom(['A', '2026-12-11'], ['B', '2027-01-15'], ['C', '2027-02-19'])
    })
    await fc.assert(fc.property(fc.array(random, { maxLength: 12 }), items => {
        const fills = items.map(i => fill(i.order, i.quantity, i.cents / 100, i.date, { fees: i.fees / 100, key: i.contract[0], expiration: i.contract[1] }))
        const { realized, open } = run(fills, [{ key: 'B', side: 'short', quantity: 2, date: '2026-12-20', kind: 'assigned' }])
        return Math.abs(total(realized) + total(open) - total(fills)) < 0.01
    }), { numRuns: 500, seed: 20261222 })
})
