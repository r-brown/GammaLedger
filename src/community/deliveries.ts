// Which legs of a trade are an assignment or a call-away, also when only the user says so.

import type { LegRealizationSummary } from '@calculations/leg-realization'
import type { EnrichedTrade } from '@types-gl/trade'
import type { NormalizedLeg } from '@types-gl/leg'
import { isBookedAround, matchAssignments, matchCalledAwayCalls } from '@trades/assignment'
import { opens, sells } from '@trades/leg-events'

type KeyOf = (leg: NormalizedLeg) => string

export interface Deliveries {
    /** The legs that ended contracts by assignment, and the shares that were bought by it. */
    assigned: ReadonlySet<NormalizedLeg>
    calledAway: ReadonlySet<NormalizedLeg>
    /** Contracts per lifecycle key that have no closing leg, and were assigned according to the user. */
    byHand: ReadonlyMap<string, number>
}

/** A short put that ended for nothing: it has a $0 closing leg, or it expired. */
interface EndedPut { strike: number; multiplier: number; date: string; left: number; key?: string; closing?: NormalizedLeg }

/** Nothing is held here any more, for example because the shares are in another trade. */
export const holdsNothing = (legs: NormalizedLeg[], { openLots }: LegRealizationSummary): boolean =>
    !legs.some(leg => leg.type === 'STOCK') || !openLots.length

function endedPuts(legs: NormalizedLeg[], { endedLots }: LegRealizationSummary, keyOf: KeyOf, assigned: ReadonlySet<NormalizedLeg>): EndedPut[] {
    const closed = legs.filter(leg => leg.type === 'PUT' && leg.orderType === 'BTC' && !leg.premium && !assigned.has(leg))
        .map((leg): EndedPut => ({ strike: Number(leg.strike), multiplier: leg.multiplier, date: leg.executionDate, left: Math.abs(leg.quantity), closing: leg }))
    const expired = endedLots.filter(({ kind, type }) => kind === 'expired' && type === 'PUT').flatMap(({ key, date, quantity }): EndedPut[] => {
        const leg = legs.find(candidate => opens(candidate) && keyOf(candidate) === key)
        return leg?.orderType === 'STO' ? [{ strike: Number(leg.strike), multiplier: leg.multiplier, date, left: quantity, key }] : []
    })
    return [...closed, ...expired].sort((a, b) => b.strike - a.strike)
}

/**
 * Puts that the user says were assigned, although the price of the shares does not show it. The shares
 * bought on one day end as many puts as they cover, the highest strike first. They cost the strike or,
 * after the premium, less, so shares bought above the strike came from the market.
 */
function matchByHand(legs: NormalizedLeg[], realization: LegRealizationSummary, keyOf: KeyOf, assigned: Set<NormalizedLeg>): Map<string, number> {
    const contracts = new Map<string, number>()
    const puts = endedPuts(legs, realization, keyOf, assigned)
    const bought = matchAssignments(legs, keyOf).purchases.map(({ legs: fills, shares, explainedShares }) => ({
        fills, left: shares - explainedShares, date: fills[0].executionDate, price: Number(fills[0].strike) || Number(fills[0].premium) || 0
    }))
    for (const date of new Set(bought.map(purchase => purchase.date))) {
        for (const put of puts.filter(({ date: ended }) => !date || !ended || isBookedAround(ended, date))) {
            const purchases = bought.filter(purchase => purchase.date === date && purchase.left > 0 && purchase.price <= put.strike + 0.01)
            const count = Math.min(put.left, Math.floor(purchases.reduce((sum, { left }) => sum + left, 0) / put.multiplier))
            if (count <= 0) continue
            put.left -= count
            if (put.key) contracts.set(put.key, (contracts.get(put.key) ?? 0) + count)
            if (put.closing) assigned.add(put.closing)
            let shares = count * put.multiplier
            for (const purchase of purchases) {
                const used = Math.min(shares, purchase.left)
                if (used <= 0) break
                purchase.left -= used
                shares -= used
                for (const leg of purchase.fills) assigned.add(leg)
            }
        }
    }
    return contracts
}

/** With all shares sold, the user means the last puts, which ended after them: their shares are in another trade. */
function lastPuts(legs: NormalizedLeg[], realization: LegRealizationSummary, keyOf: KeyOf, assigned: ReadonlySet<NormalizedLeg>): Map<string, number> {
    const lastShares = legs.filter(leg => leg.type === 'STOCK').map(leg => leg.executionDate).sort().pop() ?? ''
    const puts = endedPuts(legs, realization, keyOf, assigned).filter(({ key, date }) => key && date > lastShares)
    const last = puts.map(({ date }) => date).sort().pop()
    return new Map(puts.filter(({ date }) => date === last).map(({ key = '', left }) => [key, left]))
}

export function findDeliveries(trade: EnrichedTrade, legs: NormalizedLeg[], realization: LegRealizationSummary, keyOf: KeyOf): Deliveries {
    const { purchases, buybacks } = matchAssignments(legs, keyOf)
    const assigned = new Set([...buybacks, ...purchases.filter(purchase => purchase.explainedShares > 0).flatMap(purchase => purchase.legs)])
    const calledAway = new Set(matchCalledAwayCalls(legs, keyOf).deliveries)
    for (const leg of legs.filter(({ isAssignment }) => isAssignment)) {
        const isDelivery = leg.type === 'CALL' || (leg.type === 'STOCK' && sells(leg))
        ;(isDelivery ? calledAway : assigned).add(leg)
    }
    if (trade.status !== 'Assigned' || !trade.statusOverride) return { assigned, calledAway, byHand: new Map() }
    const byHand = matchByHand(legs, realization, keyOf, assigned)
    return { assigned, calledAway, byHand: !byHand.size && holdsNothing(legs, realization) ? lastPuts(legs, realization, keyOf, assigned) : byHand }
}
