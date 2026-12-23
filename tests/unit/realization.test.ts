import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { createContext } from './helpers/context'

const { trades } = JSON.parse(readFileSync(new URL('./fixtures/tc05-pmcc-rolling-realization.json', import.meta.url), 'utf8'))

// Worked out by hand in fixtures/tc05-pmcc-rolling-realization.expected.md
describe('realized P&L of trades that are still open', () => {
    const context = createContext({ now: '2026-06-15T15:00:00Z' })
    const realized = (id: string) =>
        context.summarizeLegRealization(context.enrichTradeData(trades.find((entry: { id: string }) => entry.id === id)))
    const byDate = (summary: { realizedByDate: Map<string, number> }) =>
        [...summary.realizedByDate].map(([date, amount]) => [date, Math.round(amount * 100) / 100])

    test('PMCC: one expired and one bought-back short call', () => {
        const summary = realized('TRD-TC5P')
        expect(summary.realizedCashFlow).toBeCloseTo(238.05, 2)
        expect(summary.hasOpenGroups).toBe(true)
        expect(byDate(summary)).toEqual([['2026-02-20', 149.35], ['2026-03-10', 88.7]])
    })

    test('rolled put: the closed cycle is realized, the new put is not', () => {
        const summary = realized('TRD-TC5R')
        expect(summary.realizedCashFlow).toBeCloseTo(-71.3, 2)
        expect(byDate(summary)).toEqual([['2026-04-10', -71.3]])
    })
})
