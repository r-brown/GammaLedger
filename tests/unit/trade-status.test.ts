import { afterEach, describe, expect, test, vi } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const PAST = '2026-12-18'
const enrich = (strategy: string, legs: unknown[], extra = {}, options = {}) =>
    createContext(options).enrichTradeData(trade(strategy, legs as never, extra))
const cash = (orderType: string, strike: number | null, price: number, quantity = 1) =>
    ({ ...leg('BTC', 'CALL', strike, price, quantity, PAST, PAST), type: 'CASH', orderType, multiplier: 100 })

afterEach(() => { vi.restoreAllMocks() })

describe('how a trade ended', () => {
    test('nothing recorded: open', () => {
        expect(enrich('Long Call', [])).toMatchObject({ status: 'Open', pl: 0, quantity: 0, strikePrice: null, entryPrice: null, openedDate: '' })
    })

    test('short index option settled in cash: 5.00 received, 8.00 paid', () => {
        const settled = enrich('Short Call', [leg('STO', 'CALL', 5000, 5, 1, PAST), cash('BTC', 5000, 8)])
        expect(settled).toMatchObject({ status: 'Closed', exitReason: 'Cash Settlement', closedDate: PAST, pl: -300, openContracts: 0 })
    })

    test('long index option settled in cash, the other strike untouched', () => {
        const context = createContext()
        const settled = context.enrichTradeData(trade('Long Strangle', [
            leg('BTO', 'CALL', 5000, 5, 1, PAST), leg('BTO', 'PUT', 4800, 3, 1, PAST), cash('STC', 5000, 12) as never
        ]))
        expect(settled).toMatchObject({ status: 'Closed', pl: 400 })
        expect(settled.lifecycleMeta.unmatchedExposure).toBe(1)
    })

    test('a settlement without a strike closes whatever is open on that side', () => {
        const settled = enrich('Long Call', [leg('BTO', 'CALL', 5000, 5, 2, PAST), cash('STC', null, 12, 2)])
        expect(settled.lifecycleMeta).toMatchObject({ unmatchedExposure: 0, matchedPairs: 2, hasCashSettlementEvent: true })
    })

    test('expired after an earlier part was closed: the expiration ended it', () => {
        const put = leg('STO', 'PUT', 100, 2, 2, PAST)
        const later = [leg('STO', 'PUT', 90, 1, 1, '2026-11-20', '2026-11-02'), leg('BTC', 'PUT', 90, 0.5, 1, '2026-11-20', '2026-11-10')]
        expect(enrich('Cash-Secured Put', [put, leg('BTC', 'PUT', 100, 1, 1, PAST, '2026-12-10'), ...later])).toMatchObject({
            status: 'Expired', exitReason: 'Expired OTM', closedDate: PAST, autoExpired: true
        })
    })

    test('a wing left to expire does not keep a closed trade open', () => {
        const legs = [leg('STO', 'PUT', 100, 2, 1, '2027-01-15'), leg('BTO', 'PUT', 90, 0.5, 1, '2026-12-11'),
            leg('BTC', 'PUT', 100, 1, 1, '2027-01-15', '2026-12-21')]
        expect(enrich('Diagonal Put Spread', legs)).toMatchObject({ status: 'Closed', closedDate: '2026-12-21', pl: 50 })
        const expiredLast = [leg('STO', 'PUT', 100, 2, 1, '2027-01-15'), leg('BTO', 'PUT', 90, 0.5, 1, '2026-12-11'),
            leg('BTC', 'PUT', 100, 1, 1, '2027-01-15', '2026-12-05')]
        expect(enrich('Diagonal Put Spread', expiredLast)).toMatchObject({ status: 'Expired', closedDate: '2026-12-11', exitReason: 'Expired OTM' })
        expect(enrich('Diagonal Put Spread', expiredLast, { exitReason: 'Stop loss' }).exitReason).toBe('Stop loss')
    })

    test('assigned with the shares booked elsewhere', () => {
        const assigned = enrich('Cash-Secured Put', [leg('STO', 'PUT', 100, 2, 1, PAST)], { exitReason: 'Assigned' })
        expect(assigned).toMatchObject({ status: 'Assigned', openContracts: 0 })
        expect(enrich('Cash-Secured Put', [leg('STO', 'PUT', 100, 2, 1, PAST)], { status: 'Assigned' })).toMatchObject({ status: 'Assigned', exitReason: 'Assigned' })
        expect(enrich('Cash-Secured Put', [leg('STO', 'PUT', 100, 2, 1, PAST, PAST, { isAssignment: true })]).status).toBe('Assigned')
    })

    test('shares sold while a put is still running: rolling', () => {
        const legs = [shares('BTO', 100, 100), shares('STC', 105, 100, '2026-12-10'), leg('STO', 'PUT', 95, 1)]
        expect(enrich('Wheel', legs)).toMatchObject({ status: 'Rolling', partialClose: true })
    })

    test('an option without an expiration date stays open', () => {
        expect(enrich('Long Call', [leg('BTO', 'CALL', 100, 2, 1, '')])).toMatchObject({ status: 'Open', expirationDate: '', dte: null })
    })
})

describe('saved status', () => {
    test('your own choice wins', () => {
        const put = leg('STO', 'PUT', 100, 2)
        expect(enrich('Cash-Secured Put', [put], { statusOverride: 'closed' })).toMatchObject({ status: 'Closed', statusOverride: 'Closed' })
        const ignored = enrich('Cash-Secured Put', [put], { statusOverride: 'nonsense' })
        expect(ignored.status).toBe('Open')
        expect(ignored).not.toHaveProperty('statusOverride')
    })

    test('a saved "Expired" is dropped while a contract is running', () => {
        const put = leg('STO', 'PUT', 100, 2)
        const live = enrich('Cash-Secured Put', [put], { status: 'Expired', closedDate: '2026-12-10', exitDate: '2026-12-10', exitReason: 'Expired OTM' })
        expect(live).toMatchObject({ status: 'Open', closedDate: '' })
        expect(live.exitReason).toBeUndefined()
        expect(enrich('Cash-Secured Put', [put], { status: 'Expired', exitReason: 'Mine' }).exitReason).toBe('Mine')
        expect(enrich('Cash-Secured Put', [put], { status: 'Expired', statusOverride: 'Expired' }).status).toBe('Expired')
        expect(enrich('Long Call', [leg('BTO', 'CALL', 100, 2, 1, '')], { status: 'Expired', expirationDate: '2027-01-15' }).status).toBe('Open')
    })

    test('dates of older files are kept', () => {
        expect(enrich('Long Put', [leg('BTO', 'PUT', 100, 2, 1, undefined, '')], { entryDate: '2026-11-02', exitDate: '2026-11-12' }))
            .toMatchObject({ openedDate: '2026-11-02', closedDate: '2026-11-12' })
    })
})

describe('what a leg means', () => {
    const context = createContext()
    test.each([['shares', 'STOCK'], ['Call', 'CALL'], ['warrant', 'WARRANT'], ['', 'UNKNOWN'], [null, 'UNKNOWN']])('type %s is %s', (text, type) => {
        expect(context.normalizeLegType(text)).toBe(type)
    })
    test('contracts are 100 shares, shares and cash 1, unless the leg says otherwise', () => {
        expect(['PUT', 'STOCK', 'CASH'].map(type => context.getLegMultiplier({ type }))).toEqual([100, 1, 1])
        expect(context.getLegMultiplier({ type: 'PUT', multiplier: 10 })).toBe(10)
        expect(() => context.getLegMultiplier({ type: 'PUT', multiplier: 0 })).toThrow('Invalid leg multiplier: 0')
        expect(() => context.getLegMultiplier({ type: 'PUT', multiplier: 'x' })).toThrow('Invalid leg multiplier: x')
    })
    test('cash of a fill', () => {
        const flow = (input: unknown) => context.calculateLegCashFlow(input)
        expect(flow(leg('STO', 'PUT', 100, 2, 3, undefined, undefined, { fees: 1.5 }))).toBe(598.5)
        expect(flow(leg('STO', 'PUT', 100, -2))).toBe(200)
        expect(flow(leg('BTO', 'PUT', 100, 2, 0, undefined, undefined, { fees: 1 }))).toBe(-1)
        expect(flow({ ...shares('BTO', 0, 100), strike: 95 })).toBe(-9500)
        expect(flow(shares('BTO', 0, 100))).toBe(-0)
        expect(flow(null)).toBe(0)
    })
    test('fill time, broker time zone and price marks are kept, empty values filled', () => {
        const full = context.normalizeLeg({ type: 'put', orderType: 'STO', executionTimestamp: '2026-12-01T15:00:00Z', brokerTimeZone: 'America/New_York', priceInferred: true, priceAssumed: true }, 4)
        expect(full).toMatchObject({ type: 'PUT', quantity: 0, premium: 0, fees: 0, strike: null, executionTimestamp: '2026-12-01T15:00:00Z', brokerTimeZone: 'America/New_York', priceInferred: true, priceAssumed: true })
        expect(full.id).toMatch(/^LEG-\d+-4$/)
        expect(context.normalizeLeg({ priceInferred: true })).toMatchObject({ type: 'UNKNOWN', priceAssumed: false })
    })
})

describe('summary of the fills', () => {
    const context = createContext()
    test('a roll marked as one leg is counted as a roll, not as an opening', () => {
        const summary = context.summarizeLegs([leg('STO', 'PUT', 100, 2), { ...leg('STO', 'PUT', 95, 1), side: 'ROLL' }])
        expect(summary).toMatchObject({ openLegs: 1, rollLegs: 1, cashFlow: 300, openCashFlow: 200 })
        expect(enrich('Cash-Secured Put', [leg('STO', 'PUT', 100, 2), { ...leg('STO', 'PUT', 95, 1), side: 'ROLL' }]).rolledForward).toBe(true)
    })
    test('no legs, and fills of zero contracts', () => {
        expect(context.summarizeLegs(null)).toMatchObject({ legsCount: 0, primaryLeg: null })
        expect(context.summarizeLegs([leg('STO', 'PUT', 100, 2, 0, undefined, undefined, { fees: 1 })])).toMatchObject({ openLegs: 0, totalFees: 1, cashFlow: -1 })
    })
    test('entry price of a partly closed position is that of the contracts left', () => {
        const summary = context.summarizeLegs([
            leg('STO', 'PUT', 100, 2, 1, undefined, '2026-12-01'), leg('STO', 'PUT', 100, 3, 1, undefined, '2026-12-02'), leg('BTC', 'PUT', 100, 1, 1, undefined, '2026-12-10')
        ])
        expect(summary).toMatchObject({ hasClosedOutOpenLegs: true, entryPrice: 3, exitPrice: 1 })
        expect(summary.activeOpenLegs).toHaveLength(1)
    })
    test('a spread left after closing the other side keeps its own strikes', () => {
        const summary = context.summarizeLegs([
            leg('STO', 'PUT', 100, 2), leg('BTO', 'PUT', 95, 1), leg('STO', 'CALL', 110, 2), leg('BTO', 'CALL', 115, 1),
            leg('BTC', 'CALL', 110, 0.5, 1, undefined, '2026-12-10'), leg('STC', 'CALL', 115, 0.2, 1, undefined, '2026-12-10')
        ])
        expect(summary.verticalSpread).toEqual({ width: 5, multiplier: 100, contracts: 1 })
        expect(summary.primaryLeg.strike).toBe(100)
        expect(summary.capitalAtRisk).toBe(400)
    })
    test('only the long leg left', () => {
        const summary = context.summarizeLegs([leg('STO', 'CALL', 110, 2), leg('BTO', 'CALL', 115, 1), leg('BTC', 'CALL', 110, 0.5, 1, undefined, '2026-12-10')])
        expect(summary.primaryLeg.strike).toBe(115)
        expect(summary.nextShortCallExpiration).toBeNull()
    })
    test('contracts still open: closed and expired ones do not count', () => {
        expect(context.getNetOpenOptionContracts([leg('STO', 'PUT', 100, 2, 3), leg('BTC', 'PUT', 100, 1, 1, undefined, '2026-12-10'),
            leg('BTO', 'PUT', 90, 1, 5, PAST), shares('BTO', 100, 100)])).toBe(2)
        expect(context.getNetOpenOptionContracts([])).toBe(0)
    })
})

describe('quantity', () => {
    test.each([
        ['sold puts in two fills', [leg('STO', 'PUT', 100, 2), leg('STO', 'PUT', 100, 2, 2)], -3], ['bought calls', [leg('BTO', 'CALL', 100, 2, 2)], 2],
        ['shares', [shares('BTO', 10, 150)], 150], ['closing fill only', [leg('BTC', 'PUT', 100, 1, 2)], 2], ['zero shares', [shares('BTO', 10, 0)], 0]
    ])('%s', (_, legs, quantity) => expect(enrich('Any', legs).quantity).toBe(quantity))
})

test('without a price, shares are carried at cost and one warning is logged', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const context = createContext()
    context._wheelPriceFallbackWarned = false
    const wheel = () => context.enrichTradeData(trade('Wheel', [shares('BTO', 100, 100)]))
    expect(wheel()).toMatchObject({ marketValue: 10000, marketPriceSource: 'fallback-strike', unrealizedPL: 0 })
    wheel()
    expect(warn).toHaveBeenCalledTimes(1)
})

test('shares without any price or cost are not valued', () => {
    expect(enrich('Long Stock', [shares('BTO', 0, 100)])).toMatchObject({ marketValue: null, unrealizedPL: null, unpricedShareLegs: 1 })
})

test('trade type is that of the first opening fill', () => {
    const context = createContext()
    expect(context.getTradeType({ legs: [leg('BTC', 'PUT', 100, 1), leg('STO', 'PUT', 100, 2)] })).toBe('STO')
    expect(context.getTradeType({ legs: [leg('BTC', 'PUT', 100, 1)] })).toBe('BTC')
    expect(context.getTradeType({ primaryLeg: leg('STC', 'PUT', 100, 1) })).toBe('STC')
    expect(context.getTradeType({})).toBe('BTO')
})
