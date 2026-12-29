// src/trades/wheel.ts — shares and long calls held by wheels and Poor Man's Covered Calls.
// Uses the .call(this, …) delegation pattern.

import type { LegRealizationSummary } from '@calculations/leg-realization'

interface WheelContext {
  isPmccTrade(trade: Record<string, unknown>): boolean
  getTradeOpenStockShares(trade: Record<string, unknown>): number
  summarizeLegRealization(trade: Record<string, unknown> | null | undefined): LegRealizationSummary
}

/** To six places, the most that brokers write. It also drops floating-point noise. */
export const roundShares = (shares: number): number => Math.round(shares * 1e6) / 1e6;

/** A share count as text, with its fraction. */
export const sharesText = (shares: number): string => shares.toLocaleString('en-US', { maximumFractionDigits: 6 });

/**
 * True when a trade has an assignment event in its lifecycle AND still holds
 * the assigned shares. Independent of CC coverage — covered wheels still
 * count as "assigned inventory" for tables and risk views.
 */
export function hasAssignedInventory(
    this: WheelContext,
    trade: Record<string, unknown> = {}
): boolean {
    const meta = trade?.lifecycleMeta as { hasAssignmentEvent?: boolean } | undefined;
    if (!meta?.hasAssignmentEvent) return false;
    return this.getTradeOpenStockShares(trade) > 0;
}

/**
 * Cost of what a trade still holds, first in, first out: its shares and, for a PMCC, its long
 * calls. The effective basis is that cost less all option premium and dividends of the trade, so
 * market value − effective basis + realized share gains is the P&L of the whole trade.
 *
 * `shares` counts a PMCC's long calls as 100 shares each for coverage and per-share figures.
 * They are not shares: never multiply them by the share price. `longCallCost` is what the
 * long calls still held cost, their value until an option quote is known. Shares sold short
 * count negative, in `exactHeldShares` as well as in the cost. Both counts keep fractions of a share.
 */
export function computeWheelEffectiveCostBasis(
    this: WheelContext,
    trade: Record<string, unknown> = {}
): { shares: number; exactHeldShares: number; longCallCost: number; assignmentCostBasis: number; effectiveCostBasis: number } {
    const { openLots, realizedCashFlow, realizedDividends, openCashFlow } = this.summarizeLegRealization(trade);
    let heldShares = 0;
    let shareCost = 0;
    let longCalls = 0;
    let longCallCost = 0;
    for (const lot of openLots) {
        if (lot.type === 'STOCK') {
            heldShares += lot.side === 'long' ? lot.quantity : -lot.quantity;
            shareCost -= lot.cash;
        } else if (lot.type === 'CALL' && lot.side === 'long') {
            longCalls += lot.quantity;
            longCallCost -= lot.cash;
        }
    }
    const isPmcc = this.isPmccTrade(trade) && longCalls > 0;
    return {
        shares: roundShares(isPmcc && heldShares === 0 ? longCalls * 100 : heldShares),
        exactHeldShares: roundShares(heldShares),
        longCallCost: isPmcc ? longCallCost : 0,
        assignmentCostBasis: shareCost + (isPmcc ? longCallCost : 0),
        effectiveCostBasis: shareCost - realizedCashFlow - realizedDividends - openCashFlow
    };
}
