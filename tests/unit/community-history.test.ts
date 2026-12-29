// @vitest-environment jsdom
// What a shared trade says about its state, which contracts were delivered, and that hidden
// expirations stay hidden for any trade.
import { expect, it } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'
import { createTradeItem, DEFAULT_SHARE_FIELDS } from '../../src/community/trade-item'
import { discordText } from '../../src/community/discord-text'
import { dayText } from '../../src/community/wording'
import { matchAssignments, matchCalledAwayCalls, priceAssignmentShares } from '../../src/trades/assignment'
import type { NormalizedLeg } from '../../src/types/leg'
const app = createContext({ now: '2026-12-22T18:00:00Z' })
const text = (raw: Record<string, unknown>, fields = {}) => discordText(createTradeItem.call(app as never, app.enrichTradeData(raw) as never, { ...DEFAULT_SHARE_FIELDS, ...fields })!).text
const state = (raw: Record<string, unknown>) => text(raw).split('\n')[1].split(' · ')[0]
const P = (o: 'STO' | 'BTC', k: number, p: number, on: string, x = '2027-02-19', extra = {}) => leg(o, 'PUT', k, p, 1, x, on, extra)
const C = (o: 'STO' | 'BTC', k: number, p: number, on: string, x: string, extra = {}) => leg(o, 'CALL', k, p, 1, x, on, extra)
it('with shares without a price, only the put that explains them was assigned', () => {
    const t = text(trade('Wheel', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), P('STO', 22, 0.2, '2026-12-01', '2026-12-18'), P('BTC', 25, 0, '2026-12-18', '2026-12-18'), P('BTC', 22, 0, '2026-12-18', '2026-12-18'), shares('BTO', 0, 100, '2026-12-18')]))
    expect(t).toContain('Assigned 25P'); expect(t).not.toContain('Assigned 22P')
})
it('a cash settlement booked after the weekend does not give the expiration away', () => {
    const cash = leg('BTC', 'CASH' as never, 25, 1, 1, '', '2026-12-21')
    const t = text(trade('Index Put', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), cash]), { strikes: false })
    expect(t).toContain('cash settlement'); expect(t).not.toContain('21 Dec 2026'); expect(t).not.toContain('held')
})
it('a $0 close booked after the weekend does not either', () => {
    expect(text(trade('Cash-Secured Put', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), P('BTC', 25, 0, '2026-12-21', '2026-12-18')]), { strikes: false })).not.toMatch(/21 Dec 2026|held/)
})
it('only the call at the price of the sale was called away', () => {
    const t = text(trade('Covered Call', [shares('BTO', 24, 100), C('STO', 30, 0.2, '2026-12-02', '2026-12-18'), C('STO', 25, 0.5, '2026-12-02', '2026-12-18'), C('BTC', 30, 0, '2026-12-18', '2026-12-18'),
        C('BTC', 25, 0, '2026-12-18', '2026-12-18', { isAssignment: true }), shares('STC', 25, 100, '2026-12-18', { isAssignment: true })]))
    expect(t).toContain('Called away 25C'); expect(t).not.toContain('Called away 30C')
})
// The steps say what was closed, rolled, assigned or called away; the state only says that something is still held.
it.each<[string, NormalizedLeg[], object?]>([
    ['a put that is still held', [P('STO', 25, 0.6, '2026-12-01')]],
    ['half of a position', [P('STO', 25, 0.6, '2026-12-01'), P('STO', 25, 0.6, '2026-12-01'), P('BTC', 25, 0.2, '2026-12-10')]],
    ['a rolled put', [P('STO', 25, 0.6, '2026-12-01'), P('BTC', 25, 0.2, '2026-12-10'), P('STO', 24, 0.7, '2026-12-10')]],
    ['shares bought at the market', [shares('BTO', 40, 100)]],
    ['assigned shares', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), shares('BTO', 25, 100, '2026-12-18')]],
    ['shares the user calls assigned', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), shares('BTO', 24.4, 100, '2026-12-18')], { statusOverride: 'Assigned' }],
    ['a new put on the day the shares were called away', [shares('BTO', 25, 100, '2026-10-16'), C('STO', 26, 0.5, '2026-11-02', '2026-12-18'), shares('STC', 26, 100, '2026-12-18'), P('STO', 25, 0.7, '2026-12-18')]]
])('%s: the state is "Open"', (_what, legs, more = {}) => { expect(state({ ...trade('Custom', legs), ...more })).toBe('Open') })
it('a put whose shares are in another trade has nothing open: the state is "Assigned"', () => {
    expect(state({ ...trade('Cash-Secured Put', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18')]), statusOverride: 'Assigned' })).toBe('Assigned')
})

const byHand = (legs: NormalizedLeg[], fields = {}) => text({ ...trade('Wheel', legs), statusOverride: 'Assigned' }, fields)
it('a put that expired in an earlier cycle is shown, also when the user says that the last one was assigned', () => {
    const t = byHand([P('STO', 24, 0.5, '2026-10-01', '2026-10-16'), P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), shares('BTO', 24.4, 100, '2026-12-18')])
    expect(t).toContain('Expired 24P')
    expect(t).not.toContain('Expired 25P')
})
it('of two puts that expired together, only as many were assigned as there are shares, the higher strike first', () => {
    const t = byHand([P('STO', 22, 0.2, '2026-12-01', '2026-12-18'), P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), shares('BTO', 24.4, 100, '2026-12-21')])
    expect(t).toContain('Expired 22P')
    expect(t).not.toContain('Expired 25P')
})
it('shares for one of three equal puts leave two that expired', () => {
    expect(byHand([...Array(3)].map(() => P('STO', 25, 0.6, '2026-12-01', '2026-12-18')).concat(shares('BTO', 24.4, 100, '2026-12-18')), { quantity: true })).toContain('Expired 2 × 25P')
})

it('a put does not end as "Expired" when the user says that it was assigned', () => {
    expect(text({ ...trade('Wheel', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), shares('BTO', 24.4, 100, '2026-12-18')]), statusOverride: 'Assigned' })).not.toContain('Expired')
})

const keyOf = (one: NormalizedLeg) => app.buildLegLifecycleKey(one)
it.each([[25, 22], [22, 25]])('shares for one of two puts closed at $0 (%s listed first) come from the higher strike, which is deeper in the money', (first, second) => {
    const legs = [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), P('STO', 22, 0.2, '2026-12-01', '2026-12-18'),
        P('BTC', first, 0, '2026-12-18', '2026-12-18'), P('BTC', second, 0, '2026-12-18', '2026-12-18'), shares('BTO', 0, 100, '2026-12-18')]
    expect([...matchAssignments(legs, keyOf).buybacks].map(({ strike }) => strike)).toEqual([25])
    expect(priceAssignmentShares(legs, keyOf).legs.at(-1)!.premium).toBe(25)
})
const twoClosedOnFriday = (...strikes: number[]) => strikes.flatMap(strike => [P('STO', strike, 0.6, '2026-12-01', '2026-12-18'), P('BTC', strike, 0, '2026-12-18', '2026-12-18')])
it('two puts whose shares are booked on different days were both assigned', () => {
    const t = text(trade('Wheel', [...twoClosedOnFriday(25, 25), shares('BTO', 25, 100, '2026-12-18'), shares('BTO', 25, 100, '2026-12-21')]))
    expect(t).not.toContain('Bought back')
    expect(t).toContain('Assigned, 21 Dec 2026')
})
it('shares without a price that are booked on different days get the strikes, the higher one first', () => {
    const priced = app.enrichTradeData(trade('Wheel', [...twoClosedOnFriday(22, 25), shares('BTO', 0, 100, '2026-12-18'), shares('BTO', 0, 100, '2026-12-21'), shares('STC', 26, 200, '2026-12-22')]))
    expect(priced.unpricedShareLegs ?? 0).toBe(0)
    expect(priced.legs.filter(({ orderType, type }: NormalizedLeg) => type === 'STOCK' && orderType === 'BTO').map(({ premium }: NormalizedLeg) => premium)).toEqual([25, 22])
    // Premium 2 × 60, shares 200 × 26 − 100 × 25 − 100 × 22 = 500.
    expect(app.summarizeLegRealization(priced).realizedTotal).toBe(620)
})
it('one closing leg for two puts explains the shares of both days', () => {
    const legs = [leg('STO', 'PUT', 25, 0.6, 2, '2026-12-18', '2026-12-01'), leg('BTC', 'PUT', 25, 0, 2, '2026-12-18', '2026-12-18'), shares('BTO', 0, 100, '2026-12-18'), shares('BTO', 0, 100, '2026-12-21')]
    expect(priceAssignmentShares(legs, keyOf)).toMatchObject({ priced: 2, unpriced: 0 })
})
it('a third purchase finds no put left, and stays without a price', () => {
    const legs = [...twoClosedOnFriday(22, 25), shares('BTO', 0, 100, '2026-12-18'), shares('BTO', 0, 100, '2026-12-21'), shares('BTO', 0, 100, '2026-12-22')]
    expect(priceAssignmentShares(legs, keyOf)).toMatchObject({ priced: 2, unpriced: 1 })
})
it('a put flagged as assigned comes before a higher strike', () => {
    const legs = [P('BTC', 25, 0, '2026-12-18', '2026-12-18'), P('BTC', 22, 0, '2026-12-18', '2026-12-18', { isAssignment: true }), shares('BTO', 0, 100, '2026-12-18')]
    expect([...matchAssignments(legs, keyOf).buybacks].map(({ strike }) => strike)).toEqual([22])
})
it('a flagged sale ends the open call at its price, not one that expires sooner', () => {
    const near = C('STO', 30, 0.2, '2026-12-02', '2026-12-24'), called = C('STO', 25, 0.5, '2026-12-02', '2027-01-15')
    const { contracts } = matchCalledAwayCalls([shares('BTO', 24, 100), near, called, shares('STC', 25, 100, '2026-12-18', { isAssignment: true })], keyOf)
    expect([...contracts]).toEqual([[keyOf(called), 1]])
})
it('a flagged sale at another price takes the lowest strike, which is deepest in the money', () => {
    const { deliveries } = matchCalledAwayCalls([C('BTC', 30, 0, '2026-12-18', '2026-12-18'), C('BTC', 25, 0, '2026-12-18', '2026-12-18'), shares('STC', 25.5, 100, '2026-12-18', { isAssignment: true })], keyOf)
    expect([...deliveries].filter(({ type }) => type === 'CALL').map(({ strike }) => strike)).toEqual([25])
})

it('of two open calls, the one that expires on the day of a flagged sale ends first: the other still has time value', () => {
    const later = C('STO', 28, 0.6, '2026-12-01', '2027-01-15'), today = C('STO', 30, 0.6, '2026-12-01', '2026-12-18')
    const { contracts } = matchCalledAwayCalls([shares('BTO', 24, 100), later, today, shares('STC', 26.3, 100, '2026-12-18', { isAssignment: true })], keyOf)
    expect([...contracts]).toEqual([[keyOf(today), 1]])
})
it('of two open calls with one expiration, the lower strike ends first', () => {
    const high = C('STO', 30, 0.6, '2026-12-01', '2026-12-18'), low = C('STO', 28, 0.6, '2026-12-01', '2026-12-18')
    const { contracts } = matchCalledAwayCalls([shares('BTO', 24, 100), high, low, shares('STC', 26.3, 100, '2026-12-18', { isAssignment: true })], keyOf)
    expect([...contracts]).toEqual([[keyOf(low), 1]])
})
it('a contract closed at $0 before its expiration was assigned, before one that can have expired worthless', () => {
    const early = P('BTC', 28, 0, '2026-12-18', '2027-01-15'), lastDay = P('BTC', 30, 0, '2026-12-18', '2026-12-18')
    expect([...matchAssignments([lastDay, early, shares('BTO', 0, 100, '2026-12-18')], keyOf).buybacks]).toEqual([early])
    const earlyCall = C('BTC', 30, 0, '2026-12-18', '2027-01-15'), lastCall = C('BTC', 28, 0, '2026-12-18', '2026-12-18')
    const { deliveries } = matchCalledAwayCalls([lastCall, earlyCall, shares('STC', 26.3, 100, '2026-12-18', { isAssignment: true })], keyOf)
    expect(deliveries.has(earlyCall)).toBe(true)
    expect(deliveries.has(lastCall)).toBe(false)
})

it('1500 random trades: hidden strikes and expirations stay hidden', () => {
    let seed = 7
    const random = (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % below }
    const pick = <T,>(from: T[]): T => from[random(from.length)]
    const days = ['2026-10-02', '2026-10-16', '2026-10-20', '2026-11-02', '2026-11-20', '2026-11-23', '2026-12-04', '2026-12-18', '2026-12-21']
    // Fridays, with the Monday after: brokers book late.
    const monday: Record<string, string> = { '2026-10-16': '2026-10-19', '2026-11-20': '2026-11-23', '2026-12-18': '2026-12-21' }
    const expirations = [...Object.keys(monday), '2027-01-15'], strikes = [23.5, 25, 27.5]
    let late = 0
    for (let count = 0; count < 1500; count++) {
        const legs: NormalizedLeg[] = [], secret = new Set<string>()
        for (let day = 0, more = 1 + random(4); more > 0 && day < days.length; more--, day += 1 + random(3)) {
            const on = days[day], expiration = pick(expirations.filter(date => date >= on)), strike = pick(strikes), size = 1 + random(2)
            const type = pick(['PUT', 'CALL'] as const), order = pick(['STO', 'STO', 'BTO'] as const), close = order === 'STO' ? 'BTC' : 'STC'
            legs.push(leg(order, type, strike, 0.61, size, expiration, on))
            secret.add(expiration)
            const booked = monday[expiration]
            const how = random(5)
            if (how === 0) legs.push(leg(close, type, strike, 0.17, size, expiration, pick(days.filter(date => date >= on && date <= expiration))))
            if (how === 1 && booked) legs.push(shares(type === 'PUT' ? 'BTO' : 'STC', strike, 100 * size, booked))
            if (how === 2 && booked) { legs.push(leg(close, type, strike, 0, size, expiration, booked)); secret.add(booked); late++ }
            if (how === 3 && booked) { legs.push(leg(close, 'CASH' as never, strike, 0.4, size, '', booked)); secret.add(booked); late++ }
        }
        const enriched = app.enrichTradeData(trade('Wheel', legs))
        const item = createTradeItem.call(app as never, enriched, { ...DEFAULT_SHARE_FIELDS, strikes: false, returnPct: false })!
        const shown = discordText(item).text, about = JSON.stringify(legs.map(one => [one.orderType, one.type, one.strike, one.premium, one.quantity, one.executionDate, one.expirationDate]))
        for (const strike of strikes) expect(shown, about).not.toContain(strike.toFixed(2))
        // The day something was opened can show, unless a contract ended on it.
        for (const date of secret) expect(shown, about).not.toContain(dayText(date))
        if (item.daysHeld !== undefined && (item.state === 'Closed' || item.state === 'Expired')) {
            expect([...secret], about).not.toContain(new Date(Date.parse(enriched.openedDate) + item.daysHeld * 864e5).toISOString().slice(0, 10))
        }
    }
    expect(late).toBeGreaterThan(100)
})

// Which put explains shares without a price.
const expired = '2026-12-18', sold = '2026-12-01'
const enriched = (legs: NormalizedLeg[]) => app.enrichTradeData(trade('Wheel', legs))
const costs = (legs: NormalizedLeg[]) => enriched(legs).legs.filter(({ type, orderType }: NormalizedLeg) => type === 'STOCK' && orderType === 'BTO').map(({ premium }: NormalizedLeg) => premium)
const openPuts = (legs: NormalizedLeg[]) => app.summarizeLegRealization(enriched(legs)).openLots.filter(({ type }: { type: string }) => type === 'PUT').length
it('each purchase gets the strike of the put that was closed on its day', () => {
    expect(costs([P('STO', 25, 0.6, sold, '2026-12-16'), P('STO', 28, 0.6, sold, expired), P('BTC', 25, 0, '2026-12-16', '2026-12-16'), P('BTC', 28, 0, expired, expired),
        shares('BTO', 0, 100, '2026-12-16'), shares('BTO', 0, 100, expired)])).toEqual([25, 28])
})
it('a put closed after the purchase does not explain it while an earlier one does', () => {
    expect(costs([P('STO', 22, 0.6, sold, '2026-12-16'), P('BTC', 22, 0, '2026-12-16', '2026-12-16'), P('STO', 25, 0.6, sold, expired), P('BTC', 25, 0, expired, expired), shares('BTO', 0, 100, '2026-12-17')])).toEqual([22])
})
it('nor while an earlier purchase left one over', () => {
    expect(costs([P('STO', 28, 0.6, sold, '2026-12-16'), P('BTC', 28, 0, '2026-12-16', '2026-12-16'), P('STO', 25, 0.6, sold, '2026-12-16'), P('BTC', 25, 0, '2026-12-16', '2026-12-16'), P('STO', 27, 0.6, sold, expired), P('BTC', 27, 0, expired, expired),
        shares('BTO', 0, 100, '2026-12-16'), shares('BTO', 0, 100, '2026-12-17')])).toEqual([28, 25])
})
it('a put marked as assigned explains the shares before one that was closed on a nearer day', () => {
    expect(costs([P('STO', 25, 0.6, sold, expired), P('BTC', 25, 0, expired, expired, { isAssignment: true }), P('STO', 22, 0.6, sold, '2026-12-21'), P('BTC', 22, 0, '2026-12-21', '2026-12-21'), shares('BTO', 0, 100, '2026-12-21')])).toEqual([25])
})
it('shares have no price when both an open put and one that can have expired worthless explain them', () => {
    const legs = [...twoClosedOnFriday(25, 22), shares('BTO', 0, 100, expired), P('STO', 30, 0.6, sold, '2026-12-24'), shares('BTO', 0, 100, '2026-12-21')]
    expect(costs(legs)).toEqual([25, 0])
    expect(enriched(legs).unpricedShareLegs).toBe(1)
})
it('shares booked on Monday are from the put closed on Friday, although another put is open: weekend booking is more common than early assignment', () => {
    expect(costs([P('STO', 25, 0.6, sold, expired), P('BTC', 25, 0, expired, expired), P('STO', 30, 0.6, sold, '2026-12-24'), shares('BTO', 0, 100, '2026-12-21')])).toEqual([25])
})
it('shares explained only by what an earlier purchase left over have an assumed price', () => {
    const { legs } = priceAssignmentShares([...twoClosedOnFriday(25, 22), shares('BTO', 0, 100, expired), shares('BTO', 0, 100, '2026-12-21')], keyOf)
    expect(legs.filter(({ type }) => type === 'STOCK').map(({ premium, priceAssumed }) => [premium, priceAssumed])).toEqual([[25, false], [22, true]])
})
it('two puts assigned at an average price are closed, whatever is left of an earlier buyback', () => {
    expect(openPuts([...twoClosedOnFriday(25, 25), shares('BTO', 25, 100, expired),
        P('STO', 30, 0.6, sold, '2026-12-24'), P('STO', 28, 0.6, sold, '2026-12-24'), shares('BTO', 29, 200, '2026-12-21')])).toBe(0)
})

// The user set the status to "Assigned".
const put = P('STO', 25, 0.6, sold, expired)
it('a trade that holds nothing is not "Open", and has no running days', () => {
    expect(byHand([put, shares('BTO', 25, 100, expired), shares('STC', 26, 100, '2026-12-22')]).split('\n')[1]).toBe('Assigned')
})
it('a put assigned into another trade after a cycle with shares is neither "Open" nor "Expired"', () => {
    const t = byHand([P('STO', 24, 0.5, '2026-10-01', '2026-10-16'), shares('BTO', 24, 100, '2026-10-16'), shares('STC', 26, 100, '2026-11-02'), put])
    expect(t.split('\n')[1]).toBe('Assigned')
    expect(t).not.toContain('Expired 25P')
})
it('a put that expired before the shares were sold stays "Expired" when nothing is held', () => {
    expect(byHand([P('STO', 24, 0.5, '2026-10-01', '2026-10-16'), put, shares('BTO', 25, 100, expired), shares('STC', 26, 100, '2026-12-22')])).toContain('Expired 24P')
})
it('a new put after the shares were sold is open', () => {
    expect(byHand([put, shares('BTO', 25, 100, expired), shares('STC', 26, 100, '2026-12-21'), P('STO', 25, 0.6, '2026-12-21')]).split('\n')[1]).toMatch(/^Open/)
})
it.each<[string, NormalizedLeg[]]>([
    ['have no date', [shares('BTO', 24.4, 100, '')]],
    ['were bought in two fills', [shares('BTO', 24.4, 60, expired), shares('BTO', 24.41, 40, expired)]],
    ['were booked on Monday', [shares('BTO', 24.4, 100, '2026-12-21')]],
    ['were booked next to a $0 close of the put', [P('BTC', 25, 0, expired, expired), shares('BTO', 24.4, 100, expired)]]
])('the put was assigned when its shares %s', (_what, bought) => {
    const t = byHand([put, ...bought])
    expect(t).toMatch(/__Assigned/)
    expect(t).not.toContain('Expired 25P')
    expect(t).not.toContain('Bought back')
})
it('shares bought above the strike do not come from the put, which expired', () => {
    const t = byHand([P('STO', 25, 0.6, '2026-10-01', '2026-10-16'), shares('BTO', 25, 100, '2026-10-16'), P('STO', 22, 0.6, sold, expired), shares('BTO', 23, 100, '2026-12-17')])
    expect(t).toContain('Expired 22P')
    expect(t).toContain('__Opened, 17 Dec 2026__')
})
it('the day and the price of shares the user calls assigned stay hidden with the strikes', () => {
    const t = byHand([put, shares('BTO', 24.4, 100, '2026-12-21')], { strikes: false })
    expect(t).not.toContain('21 Dec'); expect(t).not.toContain('24.40')
})
