import type { DollarAmount, StrikePrice } from './common'
import type { EnrichedTrade } from './trade'
export type { TickerPLInput, TickerPLRow } from '@calculations/ticker-pl.js'
import type { TickerPLRow } from '@calculations/ticker-pl.js'

/** The per-ticker rows, with the rest of the stats when they are known. */
export type TickerPLStats = Pick<Stats, 'tickerPL'> & Partial<Stats>

// ---------------------------------------------------------------------------
// §7 — Stats (AdvancedStats)
// Output of calculateAdvancedStats().
// ---------------------------------------------------------------------------

/**
 * Per-ticker performance summary, produced inside calculateAdvancedStats.
 */
export type TickerPerformanceItem = {
  ticker: string
  totalPL: DollarAmount
  tradeCount: number
  wins: number
  losses: number
  avgPL: DollarAmount
  /** Percent 0–100 */
  winRate: number
}

/**
 * Aggregated ticker performance shape (§8).
 */
export type TickerPerformance = {
  /** Items sorted by totalPL descending. */
  items: TickerPerformanceItem[]
  /** Largest |pl| across all items — used for chart scaling. */
  maxMagnitude: DollarAmount
}

/** One assigned position (wheel or PMCC) as calculateAssignmentStats describes it. */
export type AssignmentRecord = {
  trade: EnrichedTrade
  positionType: 'wheel' | 'pmcc'
  strike: StrikePrice
  initialPutPremium: DollarAmount
  callPremium: DollarAmount
  longCallCost: DollarAmount
  premiumCollected: DollarAmount
  premiumHistory: Array<{ date: string; amount: DollarAmount; label: string; category: string }>
  coveredCallCount: number
  costBasisPerShare: DollarAmount
  effectiveCostBasis: DollarAmount
  shares: number
  assignmentCostBasis: DollarAmount
  assignmentDate: string | null
  activeShortCalls: number
  activeShortCallDetails: Array<{ strike: StrikePrice; expiration: string; contracts: number }>
  coveredShares: number
  uncoveredShares: number
  coverageStatus: 'full' | 'partial' | 'none'
}

/** Assignment statistics (§9). */
export type AssignmentStats = {
  totalAssignments: number
  totalPremiumCollected: DollarAmount
  totalCoveredCalls: number
  assignments: AssignmentRecord[]
}

/**
 * Risk band for per-ticker collateral concentration.
 * - critical: share > APP_CONFIG.RISK_RULES.CRITICAL_SHARE_PCT
 * - high:     share > APP_CONFIG.RISK_RULES.TARGET_SHARE_PCT
 * - ok:       share ≤ APP_CONFIG.RISK_RULES.TARGET_SHARE_PCT
 * - caution:  reserved for a future amber-light tier; current aggregator never emits it
 */
export type RiskBand = 'critical' | 'high' | 'caution' | 'ok'

/**
 * Per-ticker collateral concentration row.
 * Capital and share are both derived from openTrades only.
 */
export type CollateralConcentration = {
  ticker: string
  capital: DollarAmount
  /** Decimal 0..1 — share of total collateralAtRisk */
  share: number
  band: RiskBand
}

/**
 * Full advanced stats object returned by calculateAdvancedStats() (§7).
 *
 * NOTE on percentages:
 *   - winRate, maxDrawdown — 0-100 scale
 *   - totalROI, annualizedROI — 0-1 decimal scale
 */
export type Stats = {
  totalTrades: number
  closedTrades: number
  activePositions: number
  assignedPositions: number
  /** Count of assigned wheel/PMCC trades currently awaiting a covered call
   *  (shares held with no active short call). Subset of `closedTrades` for
   *  realized-P&L purposes, but also contributes share-side MTM to unrealizedPL. */
  awaitingCoveragePositions: number

  totalPL: DollarAmount
  realizedPL: DollarAmount
  unrealizedPL: DollarAmount
  /** Quote coverage of the positions feeding unrealizedPL: `marked` counts
   *  positions valued with a real price (live quote or snapshot); the rest
   *  are valued at raw cashflow — open short options at full credit. */
  unrealizedQuoteCoverage: {
    marked: number
    total: number
    unmarkedTickers: string[]
  }
  /** Net cash booked on open option groups — collected but not yet earned */
  pendingPremium: DollarAmount
  /** Trades with a contract that expired without a closing leg, counted as worthless. */
  assumedWorthlessTrades: number
  /** Data-integrity flags from the leg-realization engine */
  realizationAnomalies: {
    orphanCloseGroups: number
    closeAfterExpiryLegs: number
    tickers: string[]
    /** Share purchases with no price that no assigned put explains — cost basis reads $0 */
    unpricedShareLegs: number
    unpricedShareTickers: string[]
    /** Tickers whose share price rests on an open put alone */
    assumedShareTickers: string[]
  }

  wins: number
  losses: number
  /** Percent 0–100 */
  winRate: number
  /** Gross wins / gross losses; Infinity when there are no losses */
  profitFactor: number
  avgWin: DollarAmount
  avgLoss: DollarAmount
  avgWinnerDays: number
  avgLoserDays: number
  /** Per-trade expected value in dollars */
  expectancy: DollarAmount

  /** Percent per year on the capital at risk, weighted by capital and days held. */
  totalROI: number
  /** Same value as totalROI. */
  annualizedROI: number
  /** Percent 0–100 of peak cumulative realized P&L (not account equity) */
  maxDrawdown: number
  /** Peak-to-trough dip of cumulative realized P&L in dollars */
  maxDrawdownDollars: DollarAmount

  /** One daily return per closed trade for the projection; empty with fewer than 10 trades. */
  dailyReturns: number[]
  /** Null with fewer than 10 closed trades or no variation (see trade-returns.ts). */
  sharpeRatio: number | null
  /** Null with fewer than 10 closed trades; infinite when no trade lost money. */
  sortinoRatio: number | null

  totalFees: DollarAmount
  /** Percent 0–100 of gross wins, gross losses and fees together. */
  feeShareOfGross: number
  avgDaysHeld: number
  /** Capital at risk summed over closed trades. */
  totalMaxRisk: DollarAmount
  /** Same value as totalMaxRisk. */
  totalInvestment: DollarAmount
  collateralAtRisk: DollarAmount
  /** Open positions whose loss has no limit; not part of collateralAtRisk or any ROI. */
  unlimitedRiskPositions: number
  /** Closed trades left out of every ROI for the same reason. */
  unlimitedRiskClosedTrades: number
  /** Sum of trade P&L over fully closed/expired trades. */
  closedTradesPL: DollarAmount
  /** Realized option premium captured by in-flight assigned wheel/PMCC positions. */
  wheelAssignedPremium: DollarAmount
  /** Realized P&L from terminated legs inside open non-wheel positions (PMCC short-call cycles, rolling cycles). */
  openTradeRealizedPL: DollarAmount
  /** All dividends; already part of realizedPL. */
  dividendIncome: DollarAmount
  /** The dividends inside closedTradesPL. The rest is inside openTradeRealizedPL. */
  closedDividendIncome: DollarAmount
  /** Per-ticker collateral concentration over open positions, sorted desc by capital. */
  collateralByTicker: CollateralConcentration[]
  /** Per-ticker realized + unrealized breakdown, sorted by |totalPL| desc.
   *  Column sums reconcile with realizedPL / unrealizedPL / collateralAtRisk. */
  tickerPL: TickerPLRow[]

  closedTradesList: EnrichedTrade[]
  openTradesList: EnrichedTrade[]
  assignedTradesList: EnrichedTrade[]

  tickerPerformance: TickerPerformance
  assignmentStats: AssignmentStats
}
