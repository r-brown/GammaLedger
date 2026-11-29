// src/calculations/peak-risk.ts — the most an option trade could have lost at
// any point of its life. Dependency-free (structural inputs) so it can be
// unit-tested directly; see scripts/check-peak-risk.mjs.
//
// Replay the fills date by date. After each date the trade could still lose
//     −(cash booked so far + worst expiration payoff of the open contracts)
// and its capital at risk is the peak of that. For one cycle this is the
// textbook max loss (credit spread: width − credit, cash-secured put:
// strike − credit, debit trade: the debit). Across rolls it counts buyback
// debits and cycles held at the same time, and a roll booked on one day
// replaces the position instead of stacking on it.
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
//   expirations opened that day are left out.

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
     * once is left to its strategy formula.
     */
    adjusted: boolean
}

/** Fills this close together belong to one order. */
const SAME_ORDER_MS = 60 * 1000

interface Contract {
    type: 'CALL' | 'PUT'
    strike: number
    expiration: string
    multiplier: number
    net: number
}

const day = (value: string): string => (value || '').slice(0, 10)

/** Options stop trading at 21:00 UTC on expiration day (same cutoff as utils/dates). */
function pastCutoff(expiration: string, now: Date): boolean {
    const time = Date.parse(`${day(expiration)}T21:00:00Z`)
    return Number.isFinite(time) && now.getTime() > time
}

/**
 * Lowest payoff of the contracts, or null when unbounded: at each
 * expiration, the contracts expiring then or later at intrinsic value.
 */
function worstPayoff(contracts: Contract[]): number | null {
    const live = contracts.filter(contract => contract.net !== 0)
    const expirations = [...new Set(live.map(contract => contract.expiration))].sort()
    let worst = 0
    for (const expiration of expirations) {
        const payoff = worstSameDayPayoff(live.filter(contract => contract.expiration >= expiration))
        if (payoff === null) return null
        worst = Math.min(worst, payoff)
    }
    return worst
}

/** Lowest payoff of contracts valued together at intrinsic value. */
function worstSameDayPayoff(live: Contract[]): number | null {
    if (!live.length) return 0
    // Payoff is piecewise linear in the price S with kinks at the strikes. As
    // S → ∞ its slope is the net call position; below the lowest strike it is
    // evaluated at S = 0.
    const slopeUp = live.reduce((sum, c) => sum + (c.type === 'CALL' ? c.net * c.multiplier : 0), 0)
    if (slopeUp < 0) return null
    const payoffAt = (price: number) => live.reduce((sum, c) => {
        const intrinsic = c.type === 'CALL' ? Math.max(0, price - c.strike) : Math.max(0, c.strike - price)
        return sum + c.net * c.multiplier * intrinsic
    }, 0)
    return Math.min(payoffAt(0), ...live.map(c => payoffAt(c.strike)))
}

/**
 * Peak possible loss of an option-only trade. Returns null when it cannot be
 * replayed: a leg without an execution date, a strike or a CALL/PUT type.
 */
export function computePeakRisk(legs: PeakRiskLeg[], now: Date): PeakRisk | null {
    if (!legs.length) return null
    for (const leg of legs) {
        const type = (leg.type || '').toUpperCase()
        if ((type !== 'CALL' && type !== 'PUT') || !day(leg.executionDate)
            || !(Number(leg.strike) > 0) || !day(leg.expirationDate)) return null
    }

    const contracts = new Map<string, Contract>()
    const dates = [...new Set(legs.map(leg => day(leg.executionDate)))].sort()
    let cash = 0
    let peak = 0
    let unlimited = false
    let reopened = false
    let roundTrip = false
    const check = (open: Contract[], booked: number) => {
        const worst = worstPayoff(open)
        if (worst === null) unlimited = true
        else peak = Math.max(peak, -(booked + worst))
    }

    for (const date of dates) {
        const fills = legs.filter(leg => day(leg.executionDate) === date).map(leg => {
            const type = leg.type.toUpperCase() as 'CALL' | 'PUT'
            const strike = Number(leg.strike)
            const multiplier = Number(leg.multiplier) || 100
            const expiration = day(leg.expirationDate)
            return {
                key: `${type}|${strike}|${expiration}|${multiplier}`,
                contract: { type, strike, expiration, multiplier, net: 0 },
                change: (leg.action === 'SELL' ? -1 : 1) * Math.abs(Number(leg.quantity) || 0),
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
            // Earlier contracts as they stand after the day, without the day's new ones.
            const intraday = new Map(held.filter(([key]) => before.has(key) && !opened.has(key))
                .map(([key, contract]) => [key, { ...contract }]))
            for (const fill of openings) {
                const contract = intraday.get(fill.key) ?? { ...fill.contract, net: before.get(fill.key) ?? 0 }
                contract.net += fill.change
                intraday.set(fill.key, contract)
            }
            // Cash booked by then: earlier days, closes of earlier contracts, these openings.
            const booked = fills
                .filter(fill => openings.includes(fill) || (before.has(fill.key) && !opened.has(fill.key)))
                .reduce((sum, fill) => sum + fill.cashFlow, cashBefore)
            check([...intraday.values()], booked)
        }
    }

    const cycles = new Set(legs.filter(leg => leg.isOpening).map(leg => day(leg.expirationDate))).size
    const openingDates = new Set(legs.filter(leg => leg.isOpening).map(leg => day(leg.executionDate))).size
    const finished = [...contracts.values()].every(contract => contract.net === 0 || pastCutoff(contract.expiration, now))
    return {
        maxLoss: unlimited ? 'unlimited' : Number(peak.toFixed(2)),
        cycles,
        finished,
        adjusted: openingDates > 1 || reopened || (roundTrip && cycles > 1)
    }
}
