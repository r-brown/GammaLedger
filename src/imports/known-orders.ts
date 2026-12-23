// src/imports/known-orders.ts — finds the orders of a CSV file that are already in the journal.
//
// CSV files have no order numbers. The ids made from them contain the row in the file, which
// changes with every export, so orders are compared by their contents: broker, day, contract,
// action, quantity and price.

import type { EnrichedTrade, ImportLeg } from '@types-gl'

export interface SortedOrders {
    /** Not in the journal. */
    fresh: ImportLeg[]
    /** Already in the journal. */
    known: ImportLeg[]
    /** The journal has a similar order: edited there, or from another account. */
    unclear: ImportLeg[]
}

/** An order in the journal: one or more fills, possibly shared out over several positions. */
interface KnownOrder {
    ids: string[]
    order: string
    expiration: string
    quantity: number
    /** Quantity times price. */
    value: number
}

type LegLike = Pick<ImportLeg, 'type' | 'executionDate' | 'strike'> & { orderType: string | null; importSource: string | null }

const EPSILON = 1e-4
/** Limits the search for the fills of a combined order; beyond it the order counts as unclear. */
const MAX_COMBINATIONS = 20_000

/** Broker, day, action and contract, without the expiration. */
function describeOrder(ticker: string, leg: LegLike): string {
    const type = leg.type.toUpperCase()
    const strike = type === 'STOCK' ? '' : Number(leg.strike) || 0
    return [leg.importSource, leg.executionDate.slice(0, 10), leg.orderType, ticker.toUpperCase(), type, strike].join('|')
}

/** The order id, without the marks for a split order and for a repeated id. */
const plainId = (id: string) => id.replace(/^EXT-/, '').replace(/-UNMATCHED$/, '').replace(/~\d+$/, '')

function readJournal(trades: EnrichedTrade[]): KnownOrder[] {
    const orders = new Map<string, KnownOrder>()
    trades.forEach((trade) => trade.legs?.forEach((leg) => {
        if (!leg.importSource) return
        const order = describeOrder(trade.ticker || '', leg)
        const id = leg.externalId || leg.id
        const expiration = leg.expirationDate || ''
        const quantity = Math.abs(leg.quantity)
        const key = [order, expiration, id, leg.premium].join('|')
        const known = orders.get(key)
        if (known) {
            known.quantity += quantity
            known.value += quantity * leg.premium
        } else {
            // The trade form drops the order id, but the id of the leg is made from it.
            orders.set(key, { ids: [plainId(id), plainId(leg.id)], order, expiration, quantity, value: quantity * leg.premium })
        }
    }))
    return [...orders.values()]
}

const total = (fills: ImportLeg[]) => ({
    quantity: fills.reduce((sum, fill) => sum + fill.quantity, 0),
    value: fills.reduce((sum, fill) => sum + fill.quantity * fill.premium, 0)
})

const isSame = (a: { quantity: number; value: number }, b: { quantity: number; value: number }) =>
    Math.abs(a.quantity - b.quantity) < EPSILON && Math.abs(a.value - b.value) <= EPSILON * Math.max(1, b.quantity)

/** The fills that together make up the order, or null. */
function findFills(fills: ImportLeg[], order: KnownOrder): ImportLeg[] | null {
    const single = fills.find((fill) => isSame(total([fill]), order))
    if (single) return [single]

    // Usually the fills of one order follow each other in the file.
    for (let start = 0; start < fills.length; start += 1) {
        const run = { quantity: 0, value: 0 }
        for (let end = start; end < fills.length && run.quantity < order.quantity; end += 1) {
            run.quantity += fills[end].quantity
            run.value += fills[end].quantity * fills[end].premium
            if (isSame(run, order)) return fills.slice(start, end + 1)
        }
    }

    // Otherwise try every combination, keeping one for each pair of quantity and value.
    const combinations = new Map<string, { quantity: number; value: number; fills: ImportLeg[] }>([['', { quantity: 0, value: 0, fills: [] }]])
    for (const fill of fills) {
        for (const entry of [...combinations.values()]) {
            const next = { quantity: entry.quantity + fill.quantity, value: entry.value + fill.quantity * fill.premium, fills: [...entry.fills, fill] }
            if (next.quantity > order.quantity + EPSILON) continue
            if (isSame(next, order)) return next.fills
            const key = `${next.quantity.toFixed(4)}|${next.value.toFixed(4)}`
            if (!combinations.has(key)) combinations.set(key, next)
            if (combinations.size > MAX_COMBINATIONS) return null
        }
    }
    return null
}

/** Sorts the orders of a CSV file by whether the journal has them. Each group keeps the order of the file. */
export function sortKnownOrders(legs: ImportLeg[], trades: EnrichedTrade[]): SortedOrders {
    const journal = readJournal(trades)
    const known = new Set<ImportLeg>()
    const unclear = new Set<ImportLeg>()
    const unmatched = new Set(journal)
    const orderOf = (leg: ImportLeg) => describeOrder(leg.tickerSymbol || '', leg)

    const contracts = new Map<string, ImportLeg[]>()
    legs.forEach((leg) => {
        const key = `${orderOf(leg)}|${leg.expirationDate}`
        contracts.set(key, [...(contracts.get(key) || []), leg])
    })

    contracts.forEach((fills, key) => {
        const candidates = journal.filter((entry) => `${entry.order}|${entry.expiration}` === key)
        if (!candidates.length) return

        const whole = candidates.reduce((sum, entry) => ({ quantity: sum.quantity + entry.quantity, value: sum.value + entry.value }), { quantity: 0, value: 0 })
        if (isSame(total(fills), whole)) {
            fills.forEach((fill) => known.add(fill))
            candidates.forEach((entry) => unmatched.delete(entry))
            return
        }

        // Single fills first, so that no combined order takes the fill of another one.
        let left = fills
        const take = (entry: KnownOrder, found: ImportLeg[] | null) => {
            if (!found) return
            found.forEach((fill) => known.add(fill))
            left = left.filter((fill) => !known.has(fill))
            unmatched.delete(entry)
        }
        candidates.forEach((entry) => {
            const single = left.find((fill) => isSame(total([fill]), entry))
            take(entry, single ? [single] : null)
        })
        candidates.filter((entry) => unmatched.has(entry)).forEach((entry) => take(entry, findFills(left, entry)))

        if (candidates.some((entry) => unmatched.has(entry))) {
            left.forEach((fill) => unclear.add(fill))
        }
    })

    // An order whose id is in the journal with other contents was edited there. Only the
    // expiration is not part of the id, so there quantity and price decide.
    legs.filter((leg) => !known.has(leg) && !unclear.has(leg) && leg.externalId).forEach((leg) => {
        const id = plainId(leg.externalId || '')
        if ([...unmatched].some((entry) => entry.ids.includes(id) && (entry.order !== orderOf(leg) || isSame(total([leg]), entry)))) {
            unclear.add(leg)
        }
    })

    return {
        fresh: legs.filter((leg) => !known.has(leg) && !unclear.has(leg)),
        known: [...known],
        unclear: legs.filter((leg) => unclear.has(leg))
    }
}

/** Gives a new order whose id is already in use, because it was in the same row of another file, an id of its own. */
export function withUniqueIds(legs: ImportLeg[], trades: EnrichedTrade[]): ImportLeg[] {
    const used = new Set(trades.flatMap((trade) => (trade.legs || []).flatMap((leg) => [leg.externalId, leg.id])))
    return legs.map((leg) => {
        if (!leg.externalId) return leg
        let externalId = leg.externalId
        for (let n = 2; used.has(externalId) || used.has(`EXT-${externalId}`); n += 1) {
            externalId = `${leg.externalId}~${n}`
        }
        used.add(externalId)
        return { ...leg, externalId, id: `EXT-${externalId}` }
    })
}
