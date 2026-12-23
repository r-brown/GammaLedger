import { expect, test } from 'vitest'
import { computePortfolioGreeks, tradeToNetLegInputs } from '@ui/dashboard/portfolio-greeks'
import { computeNetOpenLegs } from '@calculations/net-open-legs'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const partlyCalled = () => trade('Covered Call', [
    shares('BTO', 100, 200), leg('STO', 'CALL', 105, 2, 2), shares('STC', 105, 100, '2026-12-15', { isAssignment: true })
], { id: 'CC', ticker: 'AAA' })

test('a called-away call is no longer open', () => {
    const context = createContext()
    const enriched = context.enrichTradeData(partlyCalled())
    const open = computeNetOpenLegs(tradeToNetLegInputs.call(context as never, enriched))
    expect(open.map(({ type, netQuantity }) => [type, netQuantity])).toEqual(expect.arrayContaining([['STOCK', 100], ['CALL', -1]]))
    expect(context.getNetOpenShortCalls(enriched.legs).contracts).toBe(1)
    expect(enriched.wheelCoverage).toBe('covered')
})

test('assigned shares count one delta each, sold wheels nothing', () => {
    const context = createContext({ quotes: { AAA: 103, BBB: 50 } })
    const stats = context.stats([
        trade('Wheel', [leg('STO', 'PUT', 100, 2, 1, '2026-12-18'), shares('BTO', 100, 100, '2026-12-18', { isAssignment: true })], { ticker: 'AAA' }),
        trade('Wheel', [shares('BTO', 40, 100, '2026-12-01', { isAssignment: true }), shares('STC', 45, 100, '2026-12-10')], { ticker: 'BBB' })
    ])
    expect(computePortfolioGreeks.call(context as never, stats)).toMatchObject({ netDelta: 100, unpricedTrades: 0 })
})
