// What the detail panel of a ticker uses from the app.

import type { StockMetrics, SignalsData, CompanyProfile, EarningsSurprise, CachedQuoteEntry, LiveQuote } from '../../types/integrations.js'
import type { TradeQuoteLike } from '../../calculations/market-facts.js'
import type { PayoffPosition } from '../../calculations/payoff.js'
import type { HeldBasis } from '../../trades/dividend-rows.js'
import type { AIReadView, AskCoachRequest } from '../../types/ai.js'

/** AI members GammaLedger provides; optional so non-AI contexts still type-check. */
export interface PanelAIHost {
  isAIConfigured?(): boolean
  askCoachAboutTicker?(request: AskCoachRequest): void | Promise<void>
  requestAIRead?(ticker: string): Promise<AIReadView | null>
  /** True when consent and a configured engine allow typed decisions (G2). */
  isAIDecisionAvailable?(): boolean
}

export interface PositionDetailPanelContext extends PanelAIHost {
  metricsCache: Map<string, StockMetrics | 'loading' | 'error'>
  signalsCache: Map<string, SignalsData | 'loading' | 'error'>
  profileCache: Map<string, CompanyProfile | 'loading' | 'error'>
  earningsCache: Map<string, EarningsSurprise[] | 'loading' | 'error'>
  metricsPromiseMap: Map<string, Promise<StockMetrics | null>>
  signalsPromiseMap: Map<string, Promise<SignalsData | null>>
  profilePromiseMap: Map<string, Promise<CompanyProfile | null>>
  earningsPromiseMap: Map<string, Promise<EarningsSurprise[] | null>>
  fetchSignalsData(ticker: string): Promise<SignalsData | null>
  fetchStockMetrics(ticker: string): Promise<StockMetrics | null>
  fetchCompanyProfile(ticker: string): Promise<CompanyProfile | null>
  fetchEarningsSurprise(ticker: string): Promise<EarningsSurprise[] | null>
  /** Next earnings date per ticker. */
  earningsMap?: ReadonlyMap<string, { date?: string }>
  currentDate?: Date
  isClosedStatus?(status: unknown): boolean
  finnhub: { apiKey: string | null; cache: Map<string, CachedQuoteEntry> }
  getCachedQuote(ticker: string): CachedQuoteEntry | null
  schwab?: {
    quoteCache?: ReadonlyMap<string, { price: number; capturedAt: string }>
    tradeQuoteCache?: ReadonlyMap<string, TradeQuoteLike>
  }
  /** The newest known price, or a fresh one. */
  getCurrentPrice?(ticker: string): Promise<LiveQuote>
  getOpenPosition?(trade: Record<string, unknown>): { positions: PayoffPosition[]; bookedCash: number } | null
  calculateRealizedPL?(trade: unknown): number
  computeWheelEffectiveCostBasis?(trade: Record<string, unknown>): HeldBasis
  editTrade?(id: unknown): void
  /** Opens the share window for a trade. */
  shareTrade?(trade: unknown): void
  /** The trade in the trade form, when a saved one is being edited. */
  currentEditingId?: unknown
  formatCurrency(v: unknown): string
  formatDate(v: unknown): string
  formatNumber(v: unknown, opts?: { decimals?: number }): string | null
}
