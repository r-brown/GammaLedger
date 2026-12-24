// @vitest-environment jsdom
// The Credit Playbook: its figures must be those of the trades themselves, and a missing
// price must never look like a result of $0.
import { beforeEach, expect, test } from 'vitest'
import { CREDIT_PLAYBOOK_STRATEGIES } from '../../src/ui/credit-playbook/strategies'
import { createContext, type TestContext } from './helpers/context'

type Leg = Record<string, unknown>
const option = (orderType: string, type: string, strike: number, premium: number, executionDate: string, expirationDate: string): Leg =>
    ({ orderType, type, strike, premium, executionDate, expirationDate, quantity: 1, multiplier: 100, fees: 0 })
const trade = (id: string, strategy: string, legs: Leg[], more: Leg = {}) =>
    ({ id, ticker: id, strategy, legs: legs.map((leg, index) => ({ id: `${id}-${index}`, ...leg })), ...more })

// Width 5, sold for 1.50: at most (5 - 1.50) x 100 = 350 can be lost. Bought back for 0.50: 100 profit.
const spreadLegs = [option('STO', 'PUT', 50, 2, '2026-11-02', '2027-01-15'), option('BTO', 'PUT', 45, 0.5, '2026-11-02', '2027-01-15')]
const openSpread = trade('SPREAD', 'Put Credit Spread', spreadLegs)
const closedSpread = trade('CLOSED', 'Put Credit Spread', [...spreadLegs,
    option('BTC', 'PUT', 50, 0.6, '2026-11-20', '2027-01-15'), option('STC', 'PUT', 45, 0.1, '2026-11-20', '2027-01-15')], { status: 'Closed' })
// A sold call without shares has no loss limit.
const strangle = trade('STRANGLE', 'Strangle', [option('STO', 'PUT', 90, 3, '2026-11-02', '2027-01-15'), option('STO', 'CALL', 110, 3, '2026-11-02', '2027-01-15')])
// Sold for 2.10, settled at 4.00 in cash: 210 - 400 = -190.
const settled = trade('SETTLED', 'Cash-Secured Put', [option('STO', 'PUT', 18, 2.1, '2026-10-02', '2026-10-30'),
    { ...option('BTC', 'CASH', 18, 4, '2026-10-30', ''), expirationDate: undefined }], { status: 'Closed', exitReason: 'Cash Settlement', underlyingType: 'Index' })
// Put sold for 2, shares bought at 50 and sold at 53: 200 + 300 = 500.
const wheel = trade('WHEEL', 'Wheel', [option('STO', 'PUT', 50, 2, '2026-09-01', '2026-10-02'),
    { orderType: 'BTO', type: 'STOCK', strike: 50, premium: 50, quantity: 100, multiplier: 1, fees: 0, executionDate: '2026-10-02' },
    { orderType: 'STC', type: 'STOCK', strike: 53, premium: 53, quantity: 100, multiplier: 1, fees: 0, executionDate: '2026-10-20' }], { status: 'Closed', exitReason: 'Assigned' })

let context: TestContext
beforeEach(() => {
    context = createContext()
    context.creditPlaybookStrategyOptions = [...CREDIT_PLAYBOOK_STRATEGIES]
    document.body.innerHTML = '<div id="credit-playbook-metrics"></div>'
})
const rowsOf = (...trades: Leg[]) => {
    context.trades = trades.map(item => context.enrichTradeData(item))
    return context.extractCreditPlaybookLegPairs(context.trades.map((item: Leg) => context.mapCreditTradeToEntry(item)))
}
const cardOf = (label: string) => {
    const card = [...document.querySelectorAll('.card')].find(item => item.querySelector('.card-subtitle')?.textContent === label)
    return [card?.querySelector('.card-value')?.textContent, card?.querySelector('.credit-playbook-detail-meta')?.textContent]
}

test('a finished trade has the same profit and return here as in All Trades', () => {
    const [row] = rowsOf(closedSpread)
    expect(row.allInPL).toBeCloseTo(100, 2)
    expect(row.roi).toBeCloseTo(100 / 350 * 100, 2)
    expect(context.trades[0].roi).toBeCloseTo(row.roi, 2)
})

test('a cash settlement is counted once', () => {
    const [row] = rowsOf(settled)
    expect(row.allInPL).toBeCloseTo(-190, 2)
    expect(row.realizedOptionPL).toBeCloseTo(-190, 2)
    expect(row.stockPL).toBeCloseTo(0, 2)
})

test('shares sold after an assignment are stock profit', () => {
    const [row] = rowsOf(wheel)
    expect([row.realizedOptionPL, row.realizedStockPL, row.allInPL]).toEqual([200, 300, 500])
})

test('an open position without a price has no all-in result, instead of $0', () => {
    const [row] = rowsOf(openSpread)
    expect(row.allInPL).toBeNull()
    expect(row.roi).toBeNull()
})

test('an open position with a price has one', () => {
    context.schwab.tradeQuoteCache.set('SPREAD', { unrealizedPL: 35 })
    const [row] = rowsOf(openSpread)
    expect(row.allInPL).toBe(35)
    expect(row.roi).toBeCloseTo(10, 6)
})

test('a trade without a loss limit has no return', () => {
    context.schwab.tradeQuoteCache.set('STRANGLE', { unrealizedPL: 120 })
    const [row] = rowsOf(strangle)
    expect(row.allInPL).toBe(120)
    expect(row.roi).toBeNull()
})

test('active risk is the dashboard figure and names what it leaves out', () => {
    context.renderCreditPlaybookMetrics(rowsOf(openSpread, strangle))
    expect(cardOf('Active Risk')).toEqual(['$350.00', '2 open positions, 1 without a risk limit not counted'])
    expect(context.calculateAdvancedStats().collateralAtRisk).toBe(350)
})

test('the all-in total says which positions it cannot include', () => {
    context.renderCreditPlaybookMetrics(rowsOf(openSpread))
    expect(cardOf('All-in marked P&L')).toEqual(['—', '1 open position has no price'])
    context.renderCreditPlaybookMetrics(rowsOf(openSpread, strangle, closedSpread))
    expect(cardOf('All-in marked P&L')).toEqual(['$100.00', 'Without 2 open positions that have no price'])
    context.renderCreditPlaybookMetrics(rowsOf(closedSpread))
    expect(cardOf('All-in marked P&L')).toEqual(['$100.00', 'Realized + unrealized options + stock P&L'])
})

test('four figures are shown, the others open on request and stay open', () => {
    const labels = (root: string) => [...document.querySelectorAll(`${root} .card-subtitle`)].map(item => item.textContent)
    context.renderCreditPlaybookMetrics(rowsOf(openSpread))
    expect(labels('#credit-playbook-metrics > .credit-playbook-metric-grid')).toEqual(['All-in marked P&L', 'Net Premium', 'Win Rate', 'Active Risk'])
    expect(labels('details')).toHaveLength(6)
    document.querySelector('details')!.open = true
    context.renderCreditPlaybookMetrics(rowsOf(closedSpread))
    expect(document.querySelector('details')!.open).toBe(true)
})
