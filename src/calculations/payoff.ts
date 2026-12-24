// src/calculations/payoff.ts — the most a position can lose, from its expiration payoff.
//
// Max loss = −(cash booked + lowest value the open position can have at expiration), over
// every share price from $0 up. The value is piecewise linear in the price with kinks at the
// strikes, so $0 and the strikes are the only prices to check; if it still falls above the
// highest strike the loss is unlimited.
//
// Positions with several expirations are checked at each one, with contracts that expired
// earlier gone and later ones at intrinsic value: a conservative bound for calendars and
// diagonals, exact when everything expires together. Shares never expire.

export interface PayoffPosition {
    type: 'CALL' | 'PUT' | 'STOCK'
    /** Ignored for shares. */
    strike: number
    /** YYYY-MM-DD; ignored for shares. */
    expiration: string
    multiplier: number
    /** Contracts or shares held; negative when short. */
    net: number
}

function valueAt(position: PayoffPosition, price: number): number {
    const perUnit = position.type === 'STOCK' ? price
        : position.type === 'CALL' ? Math.max(0, price - position.strike)
            : Math.max(0, position.strike - price)
    return position.net * position.multiplier * perUnit
}

/** Value of the position at expiration for one share price. */
export const payoffAt = (positions: PayoffPosition[], price: number): number =>
    positions.reduce((sum, position) => sum + valueAt(position, price), 0)

/** Dollars gained per $1 the shares rise once they are above every strike. */
export const slopeAboveStrikes = (positions: PayoffPosition[]): number =>
    positions.reduce((sum, position) => sum + (position.type === 'PUT' ? 0 : position.net * position.multiplier), 0)

function worstSameDayPayoff(positions: PayoffPosition[]): number | null {
    if (slopeAboveStrikes(positions) < 0) return null
    const prices = [0, ...positions.filter(position => position.type !== 'STOCK').map(position => position.strike)]
    return Math.min(...prices.map(price => payoffAt(positions, price)))
}

/** Lowest expiration value of the position (0 when nothing is open), or null when it has no floor. */
export function worstPayoff(positions: PayoffPosition[]): number | null {
    const live = positions.filter(position => position.net !== 0)
    if (!live.length) return 0
    const options = live.filter(position => position.type !== 'STOCK')
    if (!options.length) return worstSameDayPayoff(live)
    let worst = Number.POSITIVE_INFINITY
    for (const expiration of new Set(options.map(position => position.expiration))) {
        const payoff = worstSameDayPayoff(live.filter(position =>
            position.type === 'STOCK' || position.expiration >= expiration))
        if (payoff === null) return null
        worst = Math.min(worst, payoff)
    }
    return worst
}

/** Largest possible loss given the cash booked so far (net of fees, credits positive). */
export function maxLoss(positions: PayoffPosition[], cash: number): number | 'unlimited' {
    const worst = worstPayoff(positions)
    return worst === null ? 'unlimited' : Math.max(0, -(cash + worst))
}
