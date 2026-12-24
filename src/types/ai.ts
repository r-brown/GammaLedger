import type { AIRole } from './common'
import type { EnrichedTrade } from './trade'
import type { Stats } from './stats'

// ---------------------------------------------------------------------------
// §22 — AIAgentContext (this.context on both AI agents)
// ---------------------------------------------------------------------------

/**
 * Shared context object held by LocalInsightsAgent and AIInsightsAgent.
 * Updated via updateContext() whenever the portfolio data changes.
 */
export interface AIAgentContext {
  /** Latest advanced stats snapshot; null until first calculateAdvancedStats run. */
  stats: Stats | null

  /** Current open trades. */
  openTrades: EnrichedTrade[]
}

// ---------------------------------------------------------------------------
// §23 — Message (AI chat)
// ---------------------------------------------------------------------------

/**
 * One message in the in-memory AI chat history.
 * Not persisted across page reloads.
 */
export interface Message {
  /** Unique message identifier. */
  id: string

  /** Participant that produced the message. */
  role: AIRole

  /** Plain-text or markdown content. */
  content: string

  /** Creation time as epoch milliseconds. */
  timestamp: number
}

// ---------------------------------------------------------------------------
// AI view types shared with strict UI modules (src/ui never imports src/ai)
// ---------------------------------------------------------------------------

export type ConfidenceBand = 'high' | 'medium' | 'low'

export interface DecisionTrust {
  engine: 'jev' | 'llm'
  /** True only for JEV; LLM self-reports are not calibrated. */
  calibrated: boolean
  confidence: number | null
  band: ConfidenceBand | null
  model: string
}

export interface AIReadView extends DecisionTrust {
  /** How the setup looks for selling premium, not the direction of the stock. */
  grade: 'favorable' | 'neutral' | 'unfavorable'
  /** 'mixed' when JEV's confidence is below 0.5, whatever the top choice. */
  display: 'favorable' | 'neutral' | 'unfavorable' | 'mixed'
  probabilities: Record<string, number>
  asOf: string
}

export interface DriftView extends DecisionTrust {
  drifted: boolean
  probability: number
  asOf: string
}

export interface AskCoachRequest {
  ticker: string
  trade?: Record<string, unknown> | null
  watchlistEntry?: import('./watchlist').WatchlistEntry | null
}

export interface GroundingResult {
  checked: number
  matched: number
  unmatched: Array<{ raw: string; sentence: string }>
}
