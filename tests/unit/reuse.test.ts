// One redraw needs the same trade many times. It is worked out once, and never carried over to the next redraw.
import { describe, expect, it, vi } from 'vitest'
import { reused, reusingResults } from '../../src/calculations/reuse'
import { createContext } from './helpers/context'

const leg = (orderType: string, premium: number, date: string, changes = {}) => ({
    orderType, type: 'PUT', quantity: 2, multiplier: 100, strike: 50, premium, fees: 1, executionDate: date, expirationDate: '2027-02-19', ...changes
})
const trades = () => [
    { id: 'open', ticker: 'AAA', strategy: 'Cash-Secured Put', legs: [leg('STO', 2, '2026-11-02')] },
    { id: 'half', ticker: 'BBB', strategy: 'Cash-Secured Put', legs: [leg('STO', 2, '2026-11-02'), leg('BTC', 0.5, '2026-11-10', { quantity: 1 })] },
    { id: 'done', ticker: 'AAA', strategy: 'Cash-Secured Put', legs: [leg('STO', 2, '2026-11-02'), leg('BTC', 5, '2026-11-10')] },
    { id: 'spread', ticker: 'CCC', strategy: 'Bull Put Spread', legs: [leg('STO', 3, '2026-11-02'), leg('BTO', 1, '2026-11-02', { strike: 45 })] },
    { id: 'naked', ticker: 'DDD', strategy: 'Short Call', legs: [leg('STO', 3, '2026-11-02', { type: 'CALL' })] }
]

const freeze = (value: unknown): unknown => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(freeze) }
    return value
}

describe('results reused within one redraw', () => {
    it('reads every leg once for all statistics', () => {
        const app = createContext()
        app.stats(trades())
        app.normalizeLeg = vi.fn(app.normalizeLeg)
        app.calculateAdvancedStats()
        expect(app.normalizeLeg).toHaveBeenCalledTimes(8)
    })

    it('gives the same amounts as working everything out again', () => {
        const app = createContext()
        const together = app.stats(trades())
        const results = () => app.trades.map((trade: { legs: unknown[] }) => [app.getCapitalAtRisk(trade), app.summarizeLegs(trade.legs), app.summarizeLegRealization(trade)])
        expect(reusingResults(app, () => { results(); return results() })).toEqual(results())
        app.trades.reverse()
        expect(app.calculateAdvancedStats()).toMatchObject({ totalPL: together.totalPL, realizedPL: together.realizedPL, collateralAtRisk: together.collateralAtRisk })
    })

    it('is not changed by the statistics that use it', () => {
        const app = createContext()
        app.stats(trades())
        for (const name of ['summarizeLegs', 'summarizeLegRealization']) {
            const original = app[name]
            app[name] = (input: unknown) => freeze(original(input))
        }
        expect(() => app.calculateAdvancedStats()).not.toThrow()
    })

    it('forgets everything afterwards, so an edited trade counts at once', () => {
        const app = createContext()
        app.stats(trades())
        const trade = app.trades[2]
        reusingResults(app, () => app.summarizeLegRealization(trade))
        trade.legs[1].premium = 1
        // 2 x 100 x (2 - 1) - 2 in fees = 198
        expect(reusingResults(app, () => app.summarizeLegRealization(trade).realizedTotal)).toBe(198)
    })

    it('forgets everything after an error too', () => {
        const app = {}
        expect(() => reusingResults(app, () => { reused(app, 'x', 'key', () => 1); throw new Error('stop') })).toThrow('stop')
        expect(reused(app, 'x', 'key', () => 2)).toBe(2)
    })

    it('keeps results until the outermost redraw is over', () => {
        const app = {}
        const work = vi.fn(() => 1)
        reusingResults(app, () => {
            reusingResults(app, () => reused(app, 'x', 'key', work))
            reused(app, 'x', 'key', work)
        })
        expect(work).toHaveBeenCalledTimes(1)
    })
})
