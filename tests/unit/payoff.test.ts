import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { maxLoss, worstPayoff, type PayoffPosition } from '@calculations/payoff'
import type { NormalizedLeg } from '@types-gl/leg'
import { bruteForceMaxLoss } from './helpers/oracle'
import { leg } from './helpers/legs'
import { POSITIONS } from './helpers/positions'

const signOf = (entry: NormalizedLeg) => (entry.orderType!.startsWith('B') ? 1 : -1)
const toPositions = (legs: NormalizedLeg[]): PayoffPosition[] => legs.map(entry => ({
    type: entry.type as PayoffPosition['type'],
    strike: Number(entry.strike),
    expiration: entry.expirationDate,
    multiplier: entry.multiplier,
    net: signOf(entry) * entry.quantity
}))
const cashOf = (legs: NormalizedLeg[]) =>
    legs.reduce((sum, entry) => sum - signOf(entry) * entry.premium * entry.multiplier * entry.quantity - entry.fees, 0)

describe('max loss at expiration', () => {
    test.each(POSITIONS)('$name: $loss', ({ legs, loss }) => {
        const result = maxLoss(toPositions(legs), cashOf(legs))
        if (loss === 'unlimited') expect(result).toBe('unlimited')
        else expect(result).toBeCloseTo(loss, 2)
    })

    test('a position that cannot lose has a max loss of 0', () => {
        expect(maxLoss(toPositions([leg('STO', 'PUT', 100, 6), leg('BTO', 'PUT', 95, 0.5)]), 550)).toBe(0)
    })

    test('nothing open: only the booked cash counts', () => {
        expect(worstPayoff([])).toBe(0)
        expect(maxLoss([], -120)).toBe(120)
    })

    test('a long call that expires first leaves the later short call uncovered', () => {
        expect(maxLoss(toPositions([
            leg('STO', 'CALL', 100, 5, 1, '2027-02-19'), leg('BTO', 'CALL', 100, 3, 1, '2027-01-15')
        ]), 200)).toBe('unlimited')
    })

    test('matches trying share prices one by one, for random positions', async () => {
        const option = fc.record({
            orderType: fc.constantFrom('BTO' as const, 'STO' as const),
            type: fc.constantFrom('CALL' as const, 'PUT' as const),
            strike: fc.integer({ min: 1, max: 40 }).map(step => step * 5),
            price: fc.integer({ min: 1, max: 4000 }).map(cents => cents / 100),
            quantity: fc.integer({ min: 1, max: 5 }),
            multiplier: fc.constantFrom(10, 100)
        })
        const stock = fc.record({
            orderType: fc.constantFrom('BTO' as const, 'STO' as const),
            quantity: fc.integer({ min: 1, max: 500 }),
            price: fc.integer({ min: 100, max: 20000 }).map(cents => cents / 100)
        })
        await fc.assert(fc.property(fc.array(option, { minLength: 1, maxLength: 5 }), fc.option(stock), (options, held) => {
            const legs = options.map(o => leg(o.orderType, o.type, o.strike, o.price, o.quantity, undefined, undefined, { multiplier: o.multiplier }))
            if (held) legs.push(leg(held.orderType, 'STOCK', null, held.price, held.quantity))
            const expected = bruteForceMaxLoss(legs)
            const actual = maxLoss(toPositions(legs), cashOf(legs))
            if (expected === 'unlimited' || actual === 'unlimited') return expected === actual
            return Math.abs(expected - actual) < 0.01
        }), { numRuns: 500, seed: 20261222 })
    })
})
