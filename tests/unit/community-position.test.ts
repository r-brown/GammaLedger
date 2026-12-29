// @vitest-environment jsdom
// What a shared trade says about the position: open, partly closed or assigned, which contracts were
// delivered, and that hidden expirations stay hidden for any trade.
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
it('the second cycle of a wheel is open in full', () => {
    expect(state(trade('Wheel', [P('STO', 25, 0.6, '2026-01-05', '2026-01-16'), shares('BTO', 25, 100, '2026-01-16'), C('STO', 26, 0.5, '2026-02-02', '2026-03-20'),
        shares('STC', 26, 100, '2026-03-20'), P('STO', 25, 0.7, '2026-12-01')]))).toBe('Open')
})
it('a contract that was opened and rolled on one day is open in full', () => {
    expect(state(trade('Cash-Secured Put', [P('STO', 25, 0.6, '2026-12-01'), P('BTC', 25, 0.2, '2026-12-01'), P('STO', 24, 0.7, '2026-12-01')]))).toBe('Open')
})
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
it('a status set by hand to "Assigned" is kept', () => {
    expect(state({ ...trade('Wheel', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), shares('BTO', 24.4, 100, '2026-12-18')]), statusOverride: 'Assigned' })).toBe('Assigned')
})
it('only the call at the price of the sale was called away', () => {
    const t = text(trade('Covered Call', [shares('BTO', 24, 100), C('STO', 30, 0.2, '2026-12-02', '2026-12-18'), C('STO', 25, 0.5, '2026-12-02', '2026-12-18'), C('BTC', 30, 0, '2026-12-18', '2026-12-18'),
        C('BTC', 25, 0, '2026-12-18', '2026-12-18', { isAssignment: true }), shares('STC', 25, 100, '2026-12-18', { isAssignment: true })]))
    expect(t).toContain('Called away 25C'); expect(t).not.toContain('Called away 30C')
})
it('an assigned position whose shares were sold in part is partly closed', () => {
    expect(state(trade('Wheel', [P('STO', 25, 0.6, '2026-10-01', '2026-10-16'), P('STO', 25, 0.6, '2026-10-01', '2026-10-16'), shares('BTO', 25, 200, '2026-10-16'), shares('STC', 26, 100, '2026-11-02')]))).toBe('Partly closed')
})

const three = (legs: NormalizedLeg[], times = 3) => legs.map(one => ({ ...one, quantity: one.quantity * times }))
it.each<[string, string, NormalizedLeg[]]>([
    // Sizes over time are worked out by hand.
    ['3 puts, 1 bought back on the same day (3 → 2)', 'Partly closed', [...three([P('STO', 25, 0.6, '2026-12-01')]), P('BTC', 25, 0.2, '2026-12-01')]],
    ['3 puts rolled into 3 (3 → 3)', 'Open', three([P('STO', 25, 0.6, '2026-12-01'), P('BTC', 25, 0.2, '2026-12-10'), P('STO', 24, 0.7, '2026-12-10')])],
    ['3 puts rolled into 2 (3 → 2)', 'Partly closed', [...three([P('STO', 25, 0.6, '2026-12-01'), P('BTC', 25, 0.2, '2026-12-10')]), ...three([P('STO', 24, 0.7, '2026-12-10')], 2)]],
    ['a put closed and sold again on one day (1 → 1)', 'Open', [P('STO', 25, 0.6, '2026-12-01'), P('BTC', 25, 0.2, '2026-12-10'), P('STO', 25, 0.7, '2026-12-10')]],
    ['100 shares, 50 sold, then 0.3 from a dividend (100 → 50.3)', 'Partly closed', [shares('BTO', 24, 100), shares('STC', 25, 50, '2026-12-08'), shares('BTO', 25, 0.3, '2026-12-15')]],
    ['100 shares, 50 sold and bought again (100 → 100)', 'Open', [shares('BTO', 24, 100), shares('STC', 25, 50, '2026-12-08'), shares('BTO', 24, 50, '2026-12-15')]],
    ['a ladder of two puts, the first expired (2 → 1)', 'Partly closed', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), P('STO', 24, 0.6, '2026-12-08', '2027-01-15')]],
    ['one side of a condor closed on the day it was opened', 'Partly closed', [P('STO', 25, 0.6, '2026-12-01'), C('STO', 30, 0.6, '2026-12-01', '2027-02-19'), P('BTC', 25, 0.1, '2026-12-01')]],
    ['two long calls with a short one, one long call sold (2 → 1)', 'Partly closed', [leg('BTO', 'CALL', 20, 6, 2, '2027-12-17', '2026-10-01'), C('STO', 27, 0.5, '2026-12-01', '2027-01-15'), leg('STC', 'CALL', 20, 7, 1, '2027-12-17', '2026-12-10')]],
    ['shares bought at the market after an assigned cycle', 'Open', [P('STO', 25, 0.6, '2026-01-05', '2026-01-16'), shares('BTO', 25, 100, '2026-01-16'), shares('STC', 26, 100, '2026-03-20'), shares('BTO', 28, 100, '2026-12-01')]],
    ['shares booked the Monday after the assignment', 'Assigned', [P('STO', 25, 0.6, '2026-12-01', '2026-12-18'), shares('BTO', 25, 100, '2026-12-21')]]
])('%s: %s', (_what, expected, legs) => { expect(state(trade('Custom', legs))).toBe(expected) })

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

it('1500 random trades: hidden strikes and expirations stay hidden, and the state fits what is held', () => {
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
        const { endedLots } = app.summarizeLegRealization(enriched)
        if (item.state === 'Partly closed') expect(endedLots.length, about).toBeGreaterThan(0)
    }
    expect(late).toBeGreaterThan(100)
})
