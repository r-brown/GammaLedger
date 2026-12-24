// src/calculations/position-outlook.ts — what an open position can still end with at expiration.
//
// Result at a share price = cash of the whole trade so far (closed legs and fees included)
// + payoff of what is still open. It is a chain of straight lines that bend only at the
// strikes, so $0, the strikes and the slope above the highest one say everything.
//
// With several expirations the later contracts still have a time value nobody knows yet:
// only the worst case is given then (a conservative bound, see payoff.ts).

import { payoffAt, slopeAboveStrikes, worstPayoff, type PayoffPosition } from './payoff'

export interface PositionOutlook {
    /** Open contracts and shares, fills of the same contract added up. */
    legs: PayoffPosition[]
    /** The nearest expiration; null for shares alone. */
    expiration: string | null
    severalExpirations: boolean
    /** Share prices at which the whole trade ends at zero, lowest first. */
    breakEvens: number[]
    /** Null when it cannot be known. */
    best: number | 'unlimited' | null
    worst: number | 'unlimited'
    /** Result if the position expired at today's price. */
    atPrice: number | null
}

const cents = (value: number): number => Math.round(value * 100) / 100 || 0

function addUp(positions: PayoffPosition[]): PayoffPosition[] {
    const legs = new Map<string, PayoffPosition>()
    for (const position of positions) {
        const key = `${position.type}|${position.strike}|${position.expiration}|${position.multiplier}`
        legs.set(key, { ...position, net: position.net + (legs.get(key)?.net ?? 0) })
    }
    return [...legs.values()].filter(leg => leg.net !== 0)
        .sort((a, b) => a.expiration.localeCompare(b.expiration) || a.strike - b.strike)
}

function findBreakEvens(prices: number[], resultAt: (price: number) => number, slopeAbove: number): number[] {
    const found: number[] = []
    prices.forEach((price, index) => {
        const result = resultAt(price)
        const next = prices[index + 1]
        if (result === 0) found.push(price)
        else if (next === undefined) {
            if (result * slopeAbove < 0) found.push(price - result / slopeAbove)
        } else if (result * resultAt(next) < 0) {
            found.push(price + (next - price) * result / (result - resultAt(next)))
        }
    })
    return found.map(cents).filter(price => price > 0)
}

export function positionOutlook(positions: PayoffPosition[], bookedCash: number, price: number | null): PositionOutlook {
    const legs = addUp(positions)
    const options = legs.filter(leg => leg.type !== 'STOCK')
    const expirations = [...new Set(options.map(leg => leg.expiration))].sort()
    const severalExpirations = expirations.length > 1
    const floor = worstPayoff(legs)
    const outlook = {
        legs, severalExpirations,
        expiration: expirations[0] ?? null,
        worst: floor === null ? 'unlimited' as const : cents(bookedCash + floor)
    }
    if (severalExpirations) return { ...outlook, breakEvens: [], best: null, atPrice: null }

    const resultAt = (at: number) => cents(bookedCash + payoffAt(legs, at))
    const prices = [...new Set([0, ...options.map(leg => leg.strike)])].sort((a, b) => a - b)
    const slopeAbove = slopeAboveStrikes(legs)
    return {
        ...outlook,
        breakEvens: findBreakEvens(prices, resultAt, slopeAbove),
        best: slopeAbove > 0 ? 'unlimited' : Math.max(...prices.map(resultAt)),
        atPrice: price === null ? null : resultAt(price)
    }
}
