// src/calculations/peak-risk.ts — the most a trade can still lose (openPosition,
// computeOpenRisk) and the most it could have lost at any point of its life
// (computePeakRisk).
//
// Replay the fills date by date. After each date the trade could still lose
//     −(cash booked so far + worst expiration payoff of the open contracts)
// and its capital at risk is the peak of that. For one cycle this is the
// textbook max loss (credit spread: width − credit, cash-secured put:
// strike − credit, debit trade: the debit). Across rolls it counts buyback
// debits and cycles held at the same time, and a roll booked on one day
// replaces the position instead of stacking on it.
//
// Shares are part of the position from purchase to sale. An assigned contract is
// passed in as a closing leg without cash on the day the shares changed hands.
//
// Contracts of different expirations are each valued at intrinsic value, so
// a long option's remaining time value is ignored: a conservative bound for
// calendars and diagonals, exact for every same-expiration position. As in
// the broker margin rules, a long option only protects shorts that expire no
// later than it does: the payoff is also checked at each later expiration
// with the earlier contracts gone (a reverse calendar's short call is naked
// once its long expires).
//
// Fills carry dates, not times, so each date is checked twice:
// - After all of its fills. Contracts expiring that day count only if one of
//   that expiration was filled then (0DTE, or partly closed). Otherwise they
//   expired worthless (a finished option-only trade shows no assignment) and do
//   not stack on a replacement sold that day.
// - If every fill of the date has a time: also the position held just before
//   closing starts, replaying the orders in time (fills within a minute are
//   one order, so the legs of a spread are never checked half filled).
// - Otherwise, for each expiration opened and (partly) closed that day: the
//   position before the close, that is the earlier contracts still held plus
//   that day's openings of the expiration. Round trips within one expiration
//   on one day then add up (an upper bound, as their order is unknown); other
//   expirations opened that day are left out. Shares bought and sold that day are
//   checked against the contracts held that morning, less the assigned ones.

import { matchLots } from './lots'
import { maxLoss, worstPayoff, type PayoffPosition } from './payoff'

export interface PeakRiskLeg {
    type: string
    strike: number | null
    expirationDate: string
    executionDate: string
    /** ISO time of the fill, when known. */
    executionTimestamp?: string
    /** Contracts (sign ignored; the action carries it). */
    quantity: number
    multiplier: number
    action: 'BUY' | 'SELL' | string
    isOpening: boolean
    /** Signed cash of the fill, net of fees (credit positive). */
    cashFlow: number
}

export interface PeakRisk {
    /** Largest possible loss in dollars, or 'unlimited' when a payoff had no floor. */
    maxLoss: number | 'unlimited'
    /** Distinct expirations the trade opened contracts in. More than 1 means it was rolled. */
    cycles: number
    /** No contract is still live (all netted out or past the expiration close). */
    finished: boolean
    /**
     * The position changed after entry: opened on more than one date, reopened
     * after a close, or traded in and out across expirations. A trade entered
     * once was only ever exposed to its entry risk.
     */
    adjusted: boolean
}

/** Fills this close together belong to one order. */
const SAME_ORDER_MS = 60 * 1000

/** Shares have no expiration; this date sorts after every real one. */
const NEVER = '9999-12-31'

const day = (value: string): string => (value || '').slice(0, 10)

/** Options stop trading at 21:00 UTC on expiration day (same cutoff as utils/dates). */
function pastCutoff(expiration: string, now: Date): boolean {
    const time = Date.parse(`${day(expiration)}T21:00:00Z`)
    return Number.isFinite(time) && now.getTime() > time
}

const typeOf = (leg: PeakRiskLeg): string => (leg.type || '').toUpperCase()
const isStock = (leg: PeakRiskLeg): boolean => typeOf(leg) === 'STOCK'

/** The contract or shares of a leg with nothing held yet; null when its terms are unknown. */
function positionOf(leg: PeakRiskLeg): PayoffPosition | null {
    // Shares booked without any price: what was paid for them is unknown.
    if (isStock(leg)) return leg.cashFlow ? { type: 'STOCK', strike: 0, expiration: NEVER, multiplier: 1, net: 0 } : null
    const type = typeOf(leg)
    if ((type !== 'CALL' && type !== 'PUT') || !(Number(leg.strike) > 0) || !day(leg.expirationDate)) return null
    return { type, strike: Number(leg.strike), expiration: day(leg.expirationDate), multiplier: Number(leg.multiplier) || 100, net: 0 }
}

const keyOf = (position: PayoffPosition): string =>
    `${position.type}|${position.strike}|${position.expiration}|${position.multiplier}`

/** Contracts or shares of a leg, bought positive. */
function changeOf(leg: PeakRiskLeg): number {
    const units = Math.abs(Number(leg.quantity) || 0) * (isStock(leg) ? Number(leg.multiplier) || 1 : 1)
    return leg.action === 'SELL' ? -units : units
}

/**
 * What is still open (first in, first out; expired contracts are gone) and the cash its
 * opening fills booked. Null when a leg lacks its strike, expiration or share price.
 */
export function openPosition(legs: PeakRiskLeg[], now: Date): { positions: PayoffPosition[]; cash: number } | null {
    const terms = new Map<string, PayoffPosition>()
    const fills: Parameters<typeof matchLots>[0] = []
    for (const leg of legs) {
        const position = positionOf(leg)
        if (!position) return null
        const key = keyOf(position)
        terms.set(key, position)
        const change = changeOf(leg)
        fills.push({
            key,
            type: position.type,
            order: change < 0 ? (leg.isOpening ? 'STO' : 'STC') : (leg.isOpening ? 'BTO' : 'BTC'),
            quantity: Math.abs(change),
            cash: Number(leg.cashFlow) || 0,
            date: day(leg.executionDate),
            time: leg.executionTimestamp,
            expiration: isStock(leg) ? '' : position.expiration
        })
    }
    const { open } = matchLots(fills, [], { now })
    return {
        positions: open.map(lot => ({ ...terms.get(lot.key)!, net: lot.side === 'long' ? lot.quantity : -lot.quantity })),
        cash: open.reduce((sum, lot) => sum + lot.cash, 0)
    }
}

/** Largest loss the open part of a trade can still end with; null when its legs are incomplete. */
export function computeOpenRisk(legs: PeakRiskLeg[], now: Date): number | 'unlimited' | null {
    const open = openPosition(legs, now)
    return open ? maxLoss(open.positions, open.cash) : null
}

/** Largest loss of the position as it was opened, for finished trades whose fills have no dates. */
export function computeEntryRisk(legs: PeakRiskLeg[]): number | 'unlimited' | null {
    const openings = legs.filter(leg => leg.isOpening)
    const positions = openings.map(positionOf)
    if (!openings.length || positions.some(position => !position)) return null
    return maxLoss(
        positions.map((position, index) => ({ ...position!, net: changeOf(openings[index]) })),
        openings.reduce((sum, leg) => sum + (Number(leg.cashFlow) || 0), 0)
    )
}

/**
 * A contract cannot be closed before it was opened. A close with an earlier date (a typo) is
 * moved to the trade's next close after the opening, or the opening date without one: taken
 * literally it would leave the rest of a spread uncovered.
 */
function closesAfterOpens(legs: PeakRiskLeg[]): PeakRiskLeg[] {
    const opened = new Map<string, string>()
    const side = (leg: PeakRiskLeg) => `${keyOf(positionOf(leg)!)}|${(leg.action === 'BUY') === leg.isOpening ? 'long' : 'short'}`
    for (const leg of legs) {
        const date = day(leg.executionDate)
        const first = opened.get(side(leg))
        if (leg.isOpening && (!first || date < first)) opened.set(side(leg), date)
    }
    const isEarly = (leg: PeakRiskLeg) => !leg.isOpening && day(leg.executionDate) < (opened.get(side(leg)) ?? '')
    const closes = legs.filter(leg => !leg.isOpening && !isEarly(leg)).map(leg => day(leg.executionDate)).sort()
    return legs.map(leg => {
        if (!isEarly(leg)) return leg
        const first = opened.get(side(leg))!
        return { ...leg, executionDate: closes.find(date => date >= first) ?? first, executionTimestamp: '' }
    })
}

/**
 * Peak possible loss of a trade. Returns null when it cannot be replayed: a leg
 * without an execution date, strike, expiration or share price.
 */
export function computePeakRisk(recorded: PeakRiskLeg[], now: Date): PeakRisk | null {
    if (!recorded.length) return null
    if (recorded.some(leg => !day(leg.executionDate) || !positionOf(leg))) return null
    const legs = closesAfterOpens(recorded)

    const contracts = new Map<string, PayoffPosition>()
    const dates = [...new Set(legs.map(leg => day(leg.executionDate)))].sort()
    let cash = 0
    let peak = 0
    let unlimited = false
    let reopened = false
    let roundTrip = false
    const check = (open: PayoffPosition[], booked: number) => {
        const worst = worstPayoff(open)
        if (worst === null) unlimited = true
        else peak = Math.max(peak, -(booked + worst))
    }

    for (const date of dates) {
        const fills = legs.filter(leg => day(leg.executionDate) === date).map(leg => {
            const contract = positionOf(leg)!
            return {
                key: keyOf(contract),
                contract,
                change: changeOf(leg),
                cashFlow: Number(leg.cashFlow) || 0,
                isOpening: leg.isOpening,
                // A time dated otherwise than the fill is stale and not used.
                time: day(leg.executionTimestamp || '') === date ? Date.parse(leg.executionTimestamp!) : Number.NaN
            }
        })
        const cashBefore = cash
        const before = new Map([...contracts].map(([key, contract]) => [key, contract.net]))
        for (const fill of fills) {
            const contract = contracts.get(fill.key) ?? { ...fill.contract }
            contract.net += fill.change
            contracts.set(fill.key, contract)
            cash += fill.cashFlow
        }

        // Gone after its expiration day, and on that day too unless that expiration traded.
        const filled = new Set(fills.map(fill => fill.contract.expiration))
        const held = [...contracts].filter(([, contract]) => contract.expiration > date
            || (contract.expiration === date && filled.has(date)))
        check(held.map(([, contract]) => contract), cash)

        const timed = fills.every(fill => Number.isFinite(fill.time))
        if (timed) {
            const orders: (typeof fills)[] = []
            let last = Number.NaN
            for (const fill of [...fills].sort((a, b) => a.time - b.time)) {
                if (fill.time - last <= SAME_ORDER_MS) orders[orders.length - 1].push(fill)
                else orders.push([fill])
                last = fill.time
            }
            const running = new Map([...contracts].map(([key, contract]) => [key, { ...contract, net: before.get(key) ?? 0 }]))
            let booked = cashBefore
            let openedSinceCheck = false
            let closedToday = false
            for (const order of orders) {
                const closes = order.some(fill => !fill.isOpening)
                if (closes && openedSinceCheck) {
                    check([...running.values()].filter(contract => contract.expiration > date
                        || (contract.expiration === date && filled.has(date))), booked)
                    openedSinceCheck = false
                }
                if (order.some(fill => fill.isOpening)) {
                    if (closedToday) reopened = true
                    openedSinceCheck = true
                }
                if (closes) closedToday = true
                for (const fill of order) {
                    running.get(fill.key)!.net += fill.change
                    booked += fill.cashFlow
                }
            }
        }

        for (const expiration of filled) {
            const group = fills.filter(fill => fill.contract.expiration === expiration)
            const opened = new Set(group.filter(fill => fill.isOpening).map(fill => fill.key))
            if (!group.some(fill => !fill.isOpening && opened.has(fill.key))) continue
            roundTrip = true
            if (timed) continue
            const openings = group.filter(fill => fill.isOpening)
            // Earlier contracts as they stand after the day, without the day's new ones. Shares
            // sold on the day they arrived were still protected by what was held that morning.
            const arrived = expiration === NEVER
            const assigned = new Set(fills.filter(fill => !fill.isOpening && !fill.cashFlow).map(fill => fill.key))
            const intraday = new Map((arrived ? [...contracts] : held)
                .filter(([key, contract]) => before.has(key) && !opened.has(key) && contract.expiration >= date)
                .map(([key, contract]) => [key, { ...contract, net: arrived && !assigned.has(key) ? before.get(key)! : contract.net }]))
            for (const fill of openings) {
                const contract = intraday.get(fill.key) ?? { ...fill.contract, net: before.get(fill.key) ?? 0 }
                contract.net += fill.change
                intraday.set(fill.key, contract)
            }
            // Cash booked by then: earlier days, closes of earlier contracts, these openings.
            const booked = fills
                .filter(fill => openings.includes(fill) || (!arrived && before.has(fill.key) && !opened.has(fill.key)))
                .reduce((sum, fill) => sum + fill.cashFlow, cashBefore)
            check([...intraday.values()], booked)
        }
    }

    const cycles = new Set(legs.filter(leg => leg.isOpening && !isStock(leg)).map(leg => day(leg.expirationDate))).size
    const openingDates = new Set(legs.filter(leg => leg.isOpening).map(leg => day(leg.executionDate))).size
    const finished = [...contracts.values()].every(contract => contract.net === 0 || pastCutoff(contract.expiration, now))
    return {
        maxLoss: unlimited ? 'unlimited' : Number(peak.toFixed(2)),
        cycles,
        finished,
        adjusted: openingDates > 1 || reopened || (roundTrip && cycles > 1)
    }
}
