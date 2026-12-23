import { describe, expect, test } from 'vitest'
import { leg, shares, trade } from './helpers/legs'
import { bruteForceMaxLoss } from './helpers/oracle'
import { createContext } from './helpers/context'

describe('test helpers', () => {
    test('the brute-force payoff gives textbook answers', () => {
        expect(bruteForceMaxLoss([leg('STO', 'PUT', 100, 3), leg('BTO', 'PUT', 95, 1.5)])).toBeCloseTo(350)
        expect(bruteForceMaxLoss([leg('STO', 'CALL', 105, 2)])).toBe('unlimited')
        expect(bruteForceMaxLoss([shares('BTO', 100, 100), leg('STO', 'CALL', 105, 2)])).toBeCloseTo(9800)
    })

    test('the context runs the same wiring as the app', () => {
        const context = createContext()
        const stats = context.stats([trade('Bull Put Spread', [
            leg('STO', 'PUT', 100, 3, 1, '2026-12-18'),
            leg('BTO', 'PUT', 95, 1.5, 1, '2026-12-18')
        ])])
        expect(context.trades[0].status).toBe('Expired')
        expect(stats.realizedPL).toBe(150)
    })
})
