// src/calculations/trade-returns.ts — risk-adjusted return from closed trades.
//
// Trades are held for different lengths of time, so their returns cannot be compared directly.
// If the account earns m a day with daily variance v, a trade held d days returns about m*d with
// variance v*d. Estimating m and v from all trades on that basis gives the same ratio whether a
// strategy holds for a week or for two months. Overlap between trades and the risk-free rate are
// not considered, so the ratios are approximations.

/** Below this many trades the ratios would be noise. */
export const MIN_TRADES_FOR_RATIOS = 10

const DAYS_PER_YEAR = 365

export interface TradeReturn {
    /** P&L divided by the capital at risk (0.02 = 2%). */
    r: number
    /** Calendar days held, at least 1. */
    days: number
}

export interface TradeReturnSummary {
    /** Mean return per calendar day. */
    mean: number
    /** Standard deviation of the daily return. */
    stdDev: number
    /** Annualized; null with too few trades or no variation. */
    sharpe: number | null
    /** Annualized; null with too few trades, infinite when nothing lost money. */
    sortino: number | null
    /** One daily return per trade, with the mean and deviation above; empty with too few trades. */
    shocks: number[]
}

export function summarizeTradeReturns(trades: TradeReturn[]): TradeReturnSummary {
    const count = trades.length
    const totalDays = trades.reduce((sum, trade) => sum + trade.days, 0)
    const mean = totalDays > 0 ? trades.reduce((sum, trade) => sum + trade.r, 0) / totalDays : 0
    const variance = count > 1
        ? trades.reduce((sum, { r, days }) => sum + (r - mean * days) ** 2 / days, 0) / (count - 1)
        : 0
    // Equal trades leave a rounding remainder instead of exactly 0.
    const stdDev = variance > 1e-18 ? Math.sqrt(variance) : 0
    if (count < MIN_TRADES_FOR_RATIOS) return { mean, stdDev, sharpe: null, sortino: null, shocks: [] }

    const downside = Math.sqrt(trades.reduce((sum, { r, days }) => sum + Math.min(r, 0) ** 2 / days, 0) / count)
    const annual = Math.sqrt(DAYS_PER_YEAR)
    return {
        mean,
        stdDev,
        sharpe: stdDev > 0 ? (mean / stdDev) * annual : null,
        sortino: downside > 0 ? (mean / downside) * annual : mean > 0 ? Number.POSITIVE_INFINITY : null,
        shocks: trades.map(({ r, days }) => mean + (r - mean * days) / Math.sqrt(days))
    }
}
