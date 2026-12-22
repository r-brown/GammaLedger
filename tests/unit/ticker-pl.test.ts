import { expect, test } from 'vitest'
import { buildTickerPLRows, type TickerPLInput } from '@calculations/ticker-pl'

const input = (over: Partial<TickerPLInput>): TickerPLInput => ({
    ticker: 'AAA', closedPL: 0, openRealizedPL: 0, unrealizedPL: 0, capitalAtRisk: 0, capitalDeployed: 0,
    isWin: false, isLoss: false, isClosed: false, isOpen: false, isMarked: false, ...over
})

test('one row per ticker, largest total first, with capital, wins and marks counted', () => {
    const rows = buildTickerPLRows([
        input({ closedPL: 300, capitalDeployed: 2000, isClosed: true, isWin: true }),
        input({ closedPL: -100, capitalDeployed: 1000, isClosed: true, isLoss: true }),
        input({ openRealizedPL: 50, unrealizedPL: -400, capitalAtRisk: 1000, capitalDeployed: 1000, isOpen: true, isMarked: true }),
        input({ ticker: 'BBB', unrealizedPL: 900, capitalAtRisk: Infinity, capitalDeployed: Infinity, isOpen: true })
    ])
    expect(rows.map(row => row.ticker)).toEqual(['BBB', 'AAA'])
    const [bbb, aaa] = rows
    expect(aaa).toMatchObject({
        realizedPL: 250, unrealizedPL: -400, totalPL: -150, capitalAtRisk: 1000, capitalDeployed: 4000,
        closedTrades: 2, openPositions: 1, wins: 1, losses: 1, winRate: 50, markedPositions: 1, unmarkedPositions: 0
    })
    expect(aaa.returnOnCapital).toBeCloseTo(-150 / 4000)
    expect(bbb).toMatchObject({ totalPL: 900, capitalAtRisk: 0, returnOnCapital: null, unmarkedPositions: 1 })
})
