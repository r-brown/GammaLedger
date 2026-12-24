// The P&L of one open position, as the dashboard shows it: the whole trade after fees,
// closed legs included, the same scope as on the ticker card.
//
// With real prices it is what closing everything now would leave. A share price alone does not
// say what an option is worth, so then it is the result if the position expired at that price.

import type { EnrichedTrade } from '@types-gl/trade'
import { positionOutlook } from './position-outlook'
import type { PayoffPosition } from './payoff'
import { valueOpenPosition, type ValuationContext } from './stats'

export interface PositionResult {
    amount: number
    basis: 'market' | 'expiration'
}

interface PositionResultContext extends ValuationContext {
    getOpenPosition(trade: Record<string, unknown>): { positions: PayoffPosition[]; bookedCash: number } | null
}

/** Null when no price is known, or when several expirations leave the result open. */
export function positionResult(this: PositionResultContext, trade: EnrichedTrade, sharePrice: number | null): PositionResult | null {
    const { unrealizedPL, realizedPL, isMarked } = valueOpenPosition(this, trade)
    if (isMarked) return { amount: Math.round((unrealizedPL + realizedPL) * 100) / 100, basis: 'market' }

    const open = this.getOpenPosition(trade as unknown as Record<string, unknown>)
    const amount = open && positionOutlook(open.positions, open.bookedCash, sharePrice).atPrice
    return amount === null ? null : { amount, basis: 'expiration' }
}
