// Profit by period sent to MCP clients is realized profit, as on the dashboard.
import { expect, it } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

it('leaves out the open gain on shares still held after an assignment', () => {
    // The put earned 300. The shares cost 100 and trade at 120: 2000 more, not realized.
    const context = createContext({ quotes: { TST: 120 } })
    context.stats([trade('Wheel', [
        leg('STO', 'PUT', 100, 3, 1, '2026-12-18'), shares('BTO', 100, 100, '2026-12-18', { isAssignment: true })
    ])])
    expect(context.getClosedTradesInRange('YTD')).toHaveLength(1)
    expect({ pl: context.trades[0].pl, realized: context.calculateRealizedPL(context.trades[0]) }).toEqual({ pl: 2300, realized: 300 })
    expect(JSON.stringify(context.buildMCPContext())).toContain('"ytd":300')
})
