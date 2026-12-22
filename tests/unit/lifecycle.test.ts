import { describe, expect, test } from 'vitest'
import type { NormalizedLeg } from '@types-gl/leg'
import { leg, shares, trade } from './helpers/legs'
import { createContext } from './helpers/context'

const PAST = '2026-12-18'
const status = (strategy: string, legs: NormalizedLeg[]) => {
    const enriched = createContext().enrichTradeData(trade(strategy, legs))
    return { status: enriched.status, exitReason: enriched.exitReason || null, closedDate: enriched.closedDate || null }
}

describe('trade status from its legs (today is 2026-12-22)', () => {
    test('open contract', () => {
        expect(status('Cash-Secured Put', [leg('STO', 'PUT', 100, 3)]).status).toBe('Open')
    })

    test('bought back', () => {
        expect(status('Cash-Secured Put', [leg('STO', 'PUT', 100, 3), leg('BTC', 'PUT', 100, 1, 1, undefined, '2026-12-10')]))
            .toMatchObject({ status: 'Closed', closedDate: '2026-12-10' })
    })

    test('rolled: old contract closed, new one open', () => {
        expect(status('Cash-Secured Put', [
            leg('STO', 'PUT', 100, 3, 1, PAST),
            leg('BTC', 'PUT', 100, 4, 1, PAST, '2026-12-10'),
            leg('STO', 'PUT', 95, 4, 1, undefined, '2026-12-10')
        ]).status).toBe('Rolling')
    })

    test('ran past expiration without a closing leg', () => {
        expect(status('Cash-Secured Put', [leg('STO', 'PUT', 100, 3, 1, PAST)]))
            .toEqual({ status: 'Expired', exitReason: 'Expired OTM', closedDate: PAST })
    })

    test('put assigned, shares held', () => {
        expect(status('Wheel', [leg('STO', 'PUT', 100, 3, 1, PAST), shares('BTO', 100, 100, PAST)]).status).toBe('Assigned')
    })

    test('assigned shares with a covered call against them', () => {
        expect(status('Wheel', [
            leg('STO', 'PUT', 100, 3, 1, PAST), shares('BTO', 100, 100, PAST),
            leg('STO', 'CALL', 105, 2, 1, undefined, '2026-12-21')
        ]).status).toBe('Open')
    })

    test('shares called away', () => {
        expect(status('Wheel', [
            leg('STO', 'PUT', 100, 3, 1, '2026-11-20', '2026-11-02'), shares('BTO', 100, 100, '2026-11-20'),
            leg('STO', 'CALL', 105, 2, 1, PAST, '2026-11-23'), shares('STC', 105, 100, PAST)
        ])).toEqual({ status: 'Closed', exitReason: 'Assignment resolved', closedDate: PAST })
    })

    test('cash settled', () => {
        expect(status('Short Put', [
            leg('STO', 'PUT', 100, 3, 1, PAST),
            leg('BTC', 'CASH' as 'PUT', 100, 2, 1, PAST, PAST)
        ])).toMatchObject({ status: 'Closed', exitReason: 'Cash Settlement' })
    })
})
