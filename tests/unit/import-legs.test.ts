// The steps all imports share: naming the strategy, joining fills and finding positions.
import { describe, expect, it } from 'vitest'
import { createContext } from './helpers/context'

const context = createContext()
const leg = (orderType: string, type: string, strike: number | null = 50, changes = {}) =>
    ({ id: 'L', orderType, type, strike, quantity: 1, multiplier: 100, premium: 1, fees: 0, executionDate: '2026-11-02', expirationDate: type === 'STOCK' ? '' : '2026-12-18', externalId: null, ...changes })

describe('the strategy of imported legs', () => {
    const later = { expirationDate: '2027-01-15' }
    it.each([
        ['Imported Trade', []],
        ['Long Call', [leg('BTO', 'CALL')]], ['Short Call', [leg('STO', 'CALL')]],
        ['Long Put', [leg('BTO', 'PUT')]], ['Cash-Secured Put', [leg('STO', 'PUT')]],
        ['Stock Purchase', [leg('BTO', 'STOCK')]], ['Stock Sale', [leg('STO', 'STOCK')]],
        ['Wheel', [leg('BTO', 'STOCK', 50, { isAssignment: true })]], ['Wheel', [leg('BTO', 'STOCK'), leg('STO', 'CALL', 55)]],
        // Selling the higher put strike brings in money and gains when the price rises.
        ['Bull Put Spread', [leg('STO', 'PUT', 50), leg('BTO', 'PUT', 45)]], ['Bear Put Spread', [leg('BTO', 'PUT', 50), leg('STO', 'PUT', 45)]],
        ['Bear Call Spread', [leg('STO', 'CALL', 50), leg('BTO', 'CALL', 55)]], ['Bull Call Spread', [leg('BTO', 'CALL', 50), leg('STO', 'CALL', 55)]],
        ['Calendar Call Spread', [leg('STO', 'CALL', 50), leg('BTO', 'CALL', 50, later)]], ['Diagonal Put Spread', [leg('STO', 'PUT', 50), leg('BTO', 'PUT', 45, later)]],
        ['Imported Multi-Leg', [leg('STO', 'CALL', 55), leg('STO', 'PUT', 45)]], ['Imported Multi-Leg', [leg('BTO', 'FUTURE')]],
        ['Cash-Secured Put', [leg('BTC', 'PUT'), leg('STO', 'PUT')]], ['Long Put', [leg('BTC', 'PUT')]]
    ])('is %s', (name, legs) => expect(context.inferStrategyFromLegs(legs)).toBe(name))
})

it('fills of one order become one leg at the average price: (2 x 1.00 + 1 x 4.00) / 3 = 2.00', () => {
    const fills = [leg('STO', 'PUT', 50, { quantity: 2, fees: 1, externalId: 'a' }), leg('STO', 'PUT', 50, { premium: 4, fees: 0.5, externalId: 'b', isAssignment: true }), leg('STO', 'PUT', 45)]
    const [joined, other] = context.consolidateImportLegs(fills)
    expect(joined).toMatchObject({ quantity: 3, premium: 2, fees: 1.5, consolidatedFrom: ['a', 'b'], isAssignment: true })
    expect(other).toBe(fills[2])
    expect(context.consolidateImportLegs([leg('STO', 'PUT'), leg('STO', 'PUT')])[0]).toMatchObject({ id: 'L', quantity: 2 })
})

describe('option symbols', () => {
    it('hold ticker, expiration, type and strike in thousandths', () => {
        expect(context.parseOptionContractSymbol('xyz   270219C00052500')).toEqual({ underlying: 'XYZ', expiration: '2027-02-19', type: 'CALL', strike: 52.5, multiplier: 100 })
        expect(context.parseOptionContractSymbol('XYZ')).toBeNull()
        expect(context.parseOptionContractSymbol()).toBeNull()
    })
})

describe('finding the position a close belongs to', () => {
    it('compares ticker, type, strike, expiration and direction', () => {
        expect(context.buildPositionKey(' xyz ', leg('BTC', 'PUT'), { forMatching: true })).toBe(context.buildPositionKey('XYZ', leg('STO', 'PUT')))
        expect(context.buildPositionKey('XYZ', leg('STC', 'PUT'), { forMatching: true })).toBe(context.buildPositionKey('XYZ', leg('BTO', 'PUT')))
        expect(context.buildPositionKey('XYZ', leg('STO', 'PUT', null, { expirationDate: undefined }))).toBe('XYZ|PUT|0||short')
        expect([context.buildPositionKey('', leg('STO', 'PUT')), context.buildPositionKey('XYZ', null), context.buildPositionKey('XYZ', leg('STO', ''))]).toEqual(['', '', ''])
    })

    it('uses up the oldest position first and reports what is left', () => {
        const trades = [{ id: 'A' }, { id: 'B' }, { id: 'C' }]
        const index = new Map([['k', trades.map(trade => ({ trade, remaining: 2 }))]])
        expect(context.consumePositionMatches(index, 'k', { quantity: 3 })).toEqual({ matched: [{ trade: trades[0], quantity: 2 }, { trade: trades[1], quantity: 1 }], unmatched: 0 })
        expect(context.consumePositionMatches(index, 'k', { quantity: 5 })).toEqual({ matched: [{ trade: trades[1], quantity: 1 }, { trade: trades[2], quantity: 2 }], unmatched: 2 })
        expect(context.consumePositionMatches(index, 'other', null)).toEqual({ matched: [], unmatched: 0 })
    })
})
