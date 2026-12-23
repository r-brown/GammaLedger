import { describe, expect, test } from 'vitest'
import { limitToOpenLots, type OpenLot } from '@calculations/lots'
import { heldPositionValue } from '@ui/tables/assigned-positions'

describe('value of a held position in the wheel table', () => {
    test('shares at the market price', () => {
        expect(heldPositionValue({ positionType: 'wheel', shares: 100 }, 103, null)).toBe(10300)
    })

    test("a Poor Man's Covered Call at its option quote, never at the share price", () => {
        expect(heldPositionValue({ positionType: 'pmcc', shares: 100 }, 105, 2550)).toBe(2550)
        expect(heldPositionValue({ positionType: 'pmcc', shares: 100 }, 105, null)).toBeNull()
    })
})

describe('contracts to quote', () => {
    const lot = (key: string, side: OpenLot['side'], quantity: number): OpenLot => ({ key, type: 'PUT', side, quantity, cash: 0, date: '', expiration: '' })
    const quote = (legs: { id: string; key: string; orderType: string; quantity: number }[], lots: OpenLot[]) =>
        limitToOpenLots(legs, lots, item => item.key).map(({ id, quantity }) => [id, quantity])

    test('assigned contracts are left out, oldest first', () => {
        const legs = [{ id: 'a', key: 'P', orderType: 'STO', quantity: 2 }, { id: 'b', key: 'P', orderType: 'STO', quantity: 1 }]
        expect(quote(legs, [lot('P', 'short', 1)])).toEqual([['b', 1]])
        expect(quote(legs, [lot('P', 'short', 2)])).toEqual([['a', 1], ['b', 1]])
    })

    test('long and short contracts are counted apart, ended ones are gone', () => {
        const legs = [{ id: 'a', key: 'P', orderType: 'BTO', quantity: 1 }, { id: 'b', key: 'Q', orderType: 'STO', quantity: 1 }]
        expect(quote(legs, [lot('P', 'short', 1)])).toEqual([])
    })
})
