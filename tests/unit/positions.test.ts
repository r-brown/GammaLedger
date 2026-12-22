import { describe, expect, test } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const context = createContext()

test.each([['open', 'Open'], [' CLOSED ', 'Closed'], ['expired', 'Expired'], ['Assigned', 'Assigned'], ['rolled', 'Rolling'], ['rolling', 'Rolling'], ['', ''], ['maybe', '']])(
    'status %s is read as %s', (text, status) => expect(context.normalizeTradeStatusInput(text)).toBe(status))

test('which statuses are closed, assigned or active', () => {
    const groups = ['Open', 'Rolling', 'Closed', 'Expired', 'Assigned', undefined].map(status =>
        [context.isActiveStatus(status), context.isClosedStatus(status), context.isAssignedStatus(status)].map(Number).join(''))
    expect(groups).toEqual(['100', '100', '010', '010', '001', '000'])
})

test.each([['ETF', 'ETF'], ['etf', 'ETF'], ['index', 'Index'], ['Future', 'Future'], ['bond', 'Stock'], [null, 'Stock']])('underlying %s is %s', (type, expected) => {
    expect(context.normalizeUnderlyingType(type)).toBe(expected)
})

describe('status shown', () => {
    const covered = [shares('BTO', 100, 100)]
    test.each([
        [null, 'Unknown'], [{}, 'Unknown'], [{ status: '  ' }, 'Unknown'], [{ status: 'assigned' }, 'Assigned'], [{ status: 'expired' }, 'Expired'],
        [{ status: 'rolling' }, 'Rolling'], [{ status: 'Open' }, 'Open'], [{ status: 'Closed' }, 'Closed'],
        [{ status: 'Closed', exitReason: 'Assigned', legs: covered }, 'Assigned'],
        [{ status: 'Closed', exitReason: 'Assigned', legs: [leg('BTO', 'CALL', 80, 20)] }, 'Assigned'],
        [{ status: 'Closed', exitReason: 'Assignment resolved', legs: [...covered, shares('STC', 110, 100)] }, 'Closed'],
        [{ status: 'Closed', exitReason: 'Cash Settlement' }, 'Closed']
    ])('%j', (input, expected) => expect(context.getDisplayStatus(input)).toBe(expected))
})

test('assignment is recognized from the status or the exit reason', () => {
    expect([{ status: 'Assigned' }, { status: 'Closed', exitReason: 'Assigned' }, { status: 'Closed', exitReason: 'Cash settlement' }, { status: 'Closed' }]
        .map(input => context.isAssignmentTrade(input))).toEqual([true, true, true, false])
})

test('open shares and long calls are what was bought less what was sold', () => {
    const legs = [shares('BTO', 100, 200), shares('STC', 105, 50), shares('BTO', 100, 0),
        leg('BTO', 'CALL', 80, 20, 3), leg('STC', 'CALL', 80, 25, 1), leg('STO', 'CALL', 120, 1, 1), leg('BTO', 'CALL', 80, 20, 0), leg('BTO', 'PUT', 80, 1)]
    expect(context.getTradeOpenStockShares({ legs })).toBe(150)
    expect(context.getNetOpenLongCallContracts({ legs })).toBe(2)
    expect(context.getTradeOpenStockShares({})).toBe(0)
    expect(context.getNetOpenLongCallContracts({})).toBe(0)
    expect(context.getTradeOpenStockShares({ legs: [shares('STC', 100, 100)] })).toBe(0)
})

test('only cash legs that close a contract settle it', () => {
    const cash = (orderType: string) => ({ ...leg('BTC', 'CALL', 100, 1), type: 'CASH', orderType })
    expect(context.isCashSettledTrade({ legs: [cash('BTC')] })).toBe(true)
    expect(context.isCashSettledTrade({ legs: [cash('STC')] })).toBe(true)
    expect(context.isCashSettledTrade({ legs: [cash('BTO'), leg('STO', 'PUT', 100, 1)] })).toBe(false)
    expect(context.isCashSettledTrade({})).toBe(false)
})

describe('strategy groups', () => {
    test('by name', () => {
        expect([context.isWheelPut({ strategy: 'Cash-Secured Put' }), context.isWheelTrade({ strategy: 'Wheel' }), context.isCoveredCall({ strategy: 'Covered Call' }),
            context.isPmccTrade({ strategy: "Poor Man's Covered Call" }), context.isPmccTrade({ strategy: 'PMCC' })]).toEqual([true, true, true, true, true])
        expect([context.isWheelPut({}), context.isWheelTrade({}), context.isCoveredCall({}), context.isPmccTrade({}), context.isPmccTrade(null)]).toEqual([false, false, false, false, false])
    })
    test('an assigned put is a wheel, a cash-settled one is not', () => {
        const put = leg('STO', 'PUT', 100, 2, 1, '2026-12-18')
        const assigned = context.enrichTradeData(trade('Cash-Secured Put', [put, shares('BTO', 100, 100, '2026-12-18', { isAssignment: true })]))
        const settled = context.enrichTradeData(trade('Cash-Secured Put', [put, { ...leg('BTC', 'PUT', 100, 3, 1, '2026-12-18', '2026-12-18'), type: 'CASH' as never }]))
        expect(context.isWheelOrPmccTrade(assigned)).toBe(true)
        expect(context.isWheelOrPmccTrade(settled)).toBe(false)
        expect(context.isWheelOrPmccTrade(context.enrichTradeData(trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 2)])))).toBe(false)
    })
})

test.each([
    ['no calls', 200, 0, 'uncovered'], ['half', 200, 1, 'partial'], ['all', 200, 2, 'covered'], ['no shares', 0, 1, 'n/a']
])('coverage of a wheel: %s', (_, held, calls, expected) => {
    expect(context.getTradeWheelCoverage(trade('Wheel', [shares('BTO', 100, held), leg('STO', 'CALL', 110, 1, calls)]))).toBe(expected)
})

test('a PMCC is covered by its long calls, other trades have no coverage', () => {
    const pmcc = (sold: number) => trade('PMCC', [leg('BTO', 'CALL', 80, 25, 2, '2028-01-21'), leg('STO', 'CALL', 110, 1, sold)])
    expect([0, 1, 2].map(sold => context.getTradeWheelCoverage(pmcc(sold)))).toEqual(['uncovered', 'partial', 'covered'])
    expect(context.getTradeWheelCoverage(trade('Long Call', [leg('BTO', 'CALL', 100, 2)]))).toBe('n/a')
})

test('which trades count as realized', () => {
    const put = leg('STO', 'PUT', 100, 2, 1, '2026-12-18')
    const wheel = (extra: object) => ({ strategy: 'Wheel', status: 'Assigned', legs: [put, shares('BTO', 100, 100, '2026-12-18'), leg('STO', 'CALL', 110, 1)], ...extra })
    expect(context.isFullyRealizedTrade(null)).toBe(false)
    expect(context.isFullyRealizedTrade({ status: 'Expired' })).toBe(true)
    expect(context.isFullyRealizedTrade({ status: 'Rolling' })).toBe(false)
    expect(context.isFullyRealizedTrade(wheel({}))).toBe(false)
    expect(context.isFullyRealizedTrade(wheel({ lifecycleStatus: 'awaiting_coverage' }))).toBe(true)
    expect(context.isFullyRealizedTrade(wheel({ legs: [put, shares('BTO', 100, 100, '2026-12-18')] }))).toBe(true)
    expect(context.isFullyRealizedTrade(wheel({ legs: [shares('BTO', 100, 100)] }))).toBe(false)
})
