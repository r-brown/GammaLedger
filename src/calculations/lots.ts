// src/calculations/lots.ts — first-in, first-out matching of opening and closing fills.
//
// Every contract (and the shares) of a trade is matched on its own: BTC closes the oldest
// short lot, STC the oldest long lot. A lot carries the cash of its fill, net of fees, and
// takes its share of it along when only part of the lot is closed. What is not closed by a
// fill ends by assignment, by expiration, or with the trade; the rest is still open.
//
// Σ realized amounts + Σ open cash = Σ cash of all fills, always.

import { isPastExpiryCutoff } from '../utils/dates.js'

export interface LotFill {
    /** Identifies the contract; fills only ever match within one key. */
    key: string
    type: 'CALL' | 'PUT' | 'STOCK'
    order: 'BTO' | 'STO' | 'BTC' | 'STC'
    /** Contracts or shares, positive. */
    quantity: number
    /** Signed cash of the fill, net of fees (credit positive). */
    cash: number
    /** YYYY-MM-DD, or '' when unknown. */
    date: string
    /** ISO time of the fill, when known. */
    time?: string
    /** YYYY-MM-DD; '' for shares. */
    expiration: string
}

/** Contracts that ended on a date without a closing fill of their own. */
export interface LotEnding {
    key: string
    side: 'long' | 'short'
    quantity: number
    date: string
    kind: 'assigned'
}

export interface Realization {
    key: string
    type: LotFill['type']
    quantity: number
    amount: number
    date: string
    /** 'swept': still open when the trade was closed. 'orphan': a close without a matching open. */
    kind: 'closed' | 'assigned' | 'expired' | 'swept' | 'orphan'
}

export interface OpenLot {
    key: string
    type: LotFill['type']
    side: 'long' | 'short'
    quantity: number
    cash: number
    date: string
    expiration: string
}

const EPSILON = 1e-9
const later = (a: string, b: string): string => (a > b ? a : b)
const isOpening = (fill: LotFill): boolean => fill.order === 'BTO' || fill.order === 'STO'
const sideOf = (fill: LotFill): OpenLot['side'] => (fill.order === 'BTO' || fill.order === 'STC' ? 'long' : 'short')

/**
 * Fills by date. Within a date by time when every fill of that date has one; otherwise
 * openings come first, as a contract cannot be closed before it was opened.
 */
function inOrder(fills: LotFill[]): LotFill[] {
    const byDate = new Map<string, LotFill[]>()
    for (const fill of fills) byDate.set(fill.date, [...(byDate.get(fill.date) ?? []), fill])
    return [...byDate.keys()].sort().flatMap(date => {
        const group = byDate.get(date)!
        const timed = group.every(fill => Number.isFinite(Date.parse(fill.time ?? '')))
        return group.sort((a, b) => timed
            ? Date.parse(a.time!) - Date.parse(b.time!)
            : Number(isOpening(b)) - Number(isOpening(a)))
    })
}

/** Takes up to `quantity` from the oldest lots of a side; returns the pieces with their cash. */
function take(lots: OpenLot[], side: OpenLot['side'], quantity: number): OpenLot[] {
    const taken: OpenLot[] = []
    let left = quantity
    for (const lot of lots) {
        if (left <= EPSILON) break
        if (lot.side !== side || lot.quantity <= EPSILON) continue
        const part = Math.min(lot.quantity, left)
        const cash = lot.cash * (part / lot.quantity)
        taken.push({ ...lot, quantity: part, cash })
        lot.quantity -= part
        lot.cash -= cash
        left -= part
    }
    return taken
}

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0)

function matchKey(
    fills: LotFill[],
    endings: LotEnding[],
    opts: { now: Date; closedOn?: string }
): { realized: Realization[]; open: OpenLot[] } {
    const { key, type } = fills[0]
    const realized: Realization[] = []
    const lots: OpenLot[] = []

    /** Closes what it can; returns the part of the fill that found no lot. */
    const close = (fill: LotFill): LotFill | null => {
        const pieces = take(lots, sideOf(fill), fill.quantity)
        const matched = sum(pieces.map(piece => piece.quantity))
        if (matched > EPSILON) {
            realized.push({
                key, type, quantity: matched, kind: 'closed',
                amount: sum(pieces.map(piece => piece.cash)) + fill.cash * (matched / fill.quantity),
                date: pieces.reduce((date, piece) => later(date, piece.date), fill.date)
            })
        }
        const rest = fill.quantity - matched
        return rest > EPSILON ? { ...fill, quantity: rest, cash: fill.cash * (rest / fill.quantity) } : null
    }

    const orphan = (fill: LotFill) =>
        realized.push({ key, type, quantity: fill.quantity, amount: fill.cash, date: fill.date, kind: 'orphan' })

    const unmatched: LotFill[] = []
    for (const fill of inOrder(fills)) {
        if (!(fill.quantity > 0)) orphan(fill)
        else if (isOpening(fill)) {
            lots.push({ key, type, side: sideOf(fill), quantity: fill.quantity, cash: fill.cash, date: fill.date, expiration: fill.expiration })
        } else {
            const rest = close(fill)
            if (rest) unmatched.push(rest)
        }
    }
    // A close without a date, or dated before its opening, still closed that contract.
    for (const fill of unmatched) {
        const rest = close(fill)
        if (rest) orphan(rest)
    }

    const end = (pieces: OpenLot[], date: string, kind: Realization['kind']) => {
        const quantity = sum(pieces.map(piece => piece.quantity))
        if (quantity <= EPSILON) return
        realized.push({ key, type, quantity, amount: sum(pieces.map(piece => piece.cash)), date, kind })
    }
    for (const ending of endings) end(take(lots, ending.side, ending.quantity), ending.date, ending.kind)

    const { expiration } = fills[0]
    const expired = Boolean(expiration) && isPastExpiryCutoff(expiration, opts.now)
    if (expired || opts.closedOn !== undefined) {
        for (const side of ['long', 'short'] as const) {
            end(take(lots, side, Number.POSITIVE_INFINITY), expired ? expiration : opts.closedOn!, expired ? 'expired' : 'swept')
        }
    }
    return { realized, open: lots.filter(lot => lot.quantity > EPSILON) }
}

/**
 * Splits the fills of one trade into realized results and open lots. `closedOn` is the close
 * date of a finished trade: whatever is still open then is realized with it.
 */
export function matchLots(
    fills: LotFill[],
    endings: LotEnding[],
    opts: { now: Date; closedOn?: string }
): { realized: Realization[]; open: OpenLot[] } {
    const byKey = new Map<string, LotFill[]>()
    for (const fill of fills) byKey.set(fill.key, [...(byKey.get(fill.key) ?? []), fill])
    const results = [...byKey].map(([key, group]) => matchKey(group, endings.filter(ending => ending.key === key), opts))
    return { realized: results.flatMap(result => result.realized), open: results.flatMap(result => result.open) }
}

/**
 * Opening legs reduced to the contracts still open, newest first, because the oldest are the
 * first to be closed or assigned. Legs with nothing left are dropped; the order is kept.
 */
export function limitToOpenLots<T extends { orderType?: string | null; quantity: number }>(
    legs: T[],
    lots: OpenLot[],
    keyOf: (leg: T) => string
): T[] {
    const left = new Map<string, number>()
    for (const lot of lots) {
        const id = `${lot.key}|${lot.side}`
        left.set(id, (left.get(id) ?? 0) + lot.quantity)
    }
    return [...legs].reverse().map(leg => {
        const id = `${keyOf(leg)}|${leg.orderType === 'BTO' ? 'long' : 'short'}`
        const quantity = Math.min(Math.abs(Number(leg.quantity) || 0), left.get(id) ?? 0)
        left.set(id, (left.get(id) ?? 0) - quantity)
        return { ...leg, quantity }
    }).reverse().filter(leg => leg.quantity > EPSILON)
}
