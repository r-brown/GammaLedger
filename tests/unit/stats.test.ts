import { describe, expect, test } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const EXPIRED = '2026-12-18'

describe('trades assumed to have expired worthless', () => {
    test('expired without a closing leg counts, a $0 buyback does not', () => {
        const stats = createContext().stats([
            trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 2, 1, EXPIRED)]),
            trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 2, 1, EXPIRED), leg('BTC', 'PUT', 100, 0, 1, EXPIRED, EXPIRED)]),
            trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 2)])
        ])
        expect(stats.assumedWorthlessTrades).toBe(1)
    })

    test('an assigned put did not expire worthless', () => {
        const stats = createContext().stats([
            trade('Wheel', [leg('STO', 'PUT', 100, 2, 1, EXPIRED), shares('BTO', 100, 100, EXPIRED, { isAssignment: true })])
        ])
        expect(stats.assumedWorthlessTrades).toBe(0)
    })
})

test('a contract ends at 4 PM New York time, also in summer', () => {
    const put = () => trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 2, 1, '2026-07-17', '2026-06-15')])
    expect(createContext({ now: '2026-07-17T19:59:00Z' }).enrichTradeData(put()).status).toBe('Open')
    expect(createContext({ now: '2026-07-17T20:01:00Z' }).enrichTradeData(put()).status).toBe('Expired')
})
