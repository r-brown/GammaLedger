import { describe, expect, test } from 'vitest'
import { matchCalledAwayCalls } from '@trades/assignment'
import type { NormalizedLeg } from '@types-gl/leg'
import { leg, shares, trade } from './helpers/legs'
import { createContext } from './helpers/context'

const keyOf = (entry: NormalizedLeg) => `${entry.type}|${entry.strike}|${entry.expirationDate}`
const CALL_KEY = 'CALL|110|2027-02-19'
const twoCalls = () => [shares('BTO', 100, 200), leg('STO', 'CALL', 110, 2, 2)]
const match = (legs: NormalizedLeg[]) => {
    const { contracts, dates } = matchCalledAwayCalls(legs, keyOf)
    return { contracts: Object.fromEntries(contracts), dates: Object.fromEntries(dates) }
}

describe('short calls closed by selling the shares', () => {
    test('a sale at the strike closes one call per 100 shares, on the sale date', () => {
        expect(match([...twoCalls(), shares('STC', 110, 100, '2026-12-14')]))
            .toEqual({ contracts: { [CALL_KEY]: 1 }, dates: { [CALL_KEY]: '2026-12-14' } })
    })

    test('partial fills of one sale are added up', () => {
        expect(match([...twoCalls(), shares('STC', 110, 60, '2026-12-14'), shares('STC', 110, 40, '2026-12-14')]).contracts)
            .toEqual({ [CALL_KEY]: 1 })
    })

    test('a sale at another price is a market sale', () => {
        expect(match([...twoCalls(), shares('STC', 108, 100, '2026-12-14')]).contracts).toEqual({})
    })

    test('a sale flagged as assignment closes a call at any price', () => {
        expect(match([...twoCalls(), shares('STC', 108, 100, '2026-12-14', { isAssignment: true })]).contracts)
            .toEqual({ [CALL_KEY]: 1 })
    })

    test('a sale booked on Monday belongs to Friday\'s expiration', () => {
        expect(match([shares('BTO', 100, 100), leg('STO', 'CALL', 110, 2, 1, '2026-12-18'), shares('STC', 110, 100, '2026-12-21')]))
            .toEqual({ contracts: { 'CALL|110|2026-12-18': 1 }, dates: { 'CALL|110|2026-12-18': '2026-12-18' } })
    })

    test('calls that expired weeks earlier, were bought back, or were sold later are not touched', () => {
        const sale = shares('STC', 110, 100, '2026-12-14')
        expect(match([leg('STO', 'CALL', 110, 2, 1, '2026-11-20', '2026-11-02'), sale]).contracts).toEqual({})
        expect(match([leg('STO', 'CALL', 110, 2), leg('BTC', 'CALL', 110, 0, 1, undefined, '2026-12-14'), sale]).contracts).toEqual({})
        expect(match([leg('STO', 'CALL', 110, 2, 1, undefined, '2026-12-15'), sale]).contracts).toEqual({})
    })
})

describe('trade status after selling the shares', () => {
    const status = (salePrice: number, expiration: string) => createContext().enrichTradeData(trade('Covered Call', [
        shares('BTO', 100, 100), leg('STO', 'CALL', 110, 2, 1, expiration), shares('STC', salePrice, 100, '2026-12-14')
    ])).status

    test('called away: closed', () => expect(status(110, '2027-02-19')).toBe('Closed'))
    test('sold at market with the call still running: not closed', () => expect(status(108, '2027-02-19')).toBe('Rolling'))
    test('sold at market and the call has expired since: closed', () => expect(status(108, '2026-12-18')).toBe('Closed'))
})
