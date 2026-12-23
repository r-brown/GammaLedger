import type { EnrichedTrade } from './trade'

// ---------------------------------------------------------------------------
// §20 — Broker imports
// Every parser (Robinhood, Schwab, OFX, mapped CSV) turns its file into
// ImportTransactions; the payload builders turn those into ImportLegs and
// ImportedTrades, which enrichTradeData completes.
// Type aliases, not interfaces, so they can be passed where a generic record is expected.
// ---------------------------------------------------------------------------

/** One executed order from a broker file. Amounts are positive except `total`. */
export type ImportTransaction = {
  /** Stable across repeated imports of the same file; used to skip duplicates. */
  externalId: string
  /** Transactions with the same key were one order. */
  groupKey: string
  tag: string
  orderType: string
  tradeDate: string
  tradeTimeKey: string
  ticker: string
  underlying: string
  /** 'CALL', 'PUT', or '' for shares. */
  optionType: string
  /** For shares, the price per share. */
  strike: number | null
  expiration: string
  multiplier: number
  quantity: number
  price: number
  /** Signed net cash as the broker reports it. */
  total: number
  fees: number
  category: 'OPTION' | 'STOCK'
  securityId: string | null
  memo: string
  currency: string
  importSource?: string
  isAssignment?: boolean
}

/** A leg built from a transaction, before enrichTradeData normalizes it. */
export type ImportLeg = {
  id: string
  orderType: string
  type: string
  quantity: number
  multiplier: number
  executionDate: string
  expirationDate: string
  strike: number | null
  premium: number
  fees: number
  underlyingPrice: number | null
  externalId: string | null
  importGroupId: string | null
  importSource: string
  importBatchId?: string | null
  /** Only used while matching; removed before the leg joins a trade. */
  tickerSymbol?: string
  isAssignment?: boolean
  notes?: string
  /** External ids of the partial fills this leg combines. */
  consolidatedFrom?: string[]
}

/** The leg fields that identify a position. Imported and saved legs both have them. */
export type PositionLeg = {
  type?: string
  strike?: number | null
  expirationDate?: string
  quantity?: number
}

/** A new trade proposed by an import, before enrichTradeData. */
export type ImportedTrade = {
  id: string
  ticker: string
  strategy: string
  status?: string
  exitReason?: string
  notes: string
  legs: ImportLeg[]
  importBatchId?: string | null
  /** The user has to approve this trade. */
  importReview: boolean
}

/** Counts collected while an import runs. */
export type ImportStats = {
  totalTransactions: number
  totalGroups: number
  openingLegs: number
  closingLegs: number
  /** Contracts or shares, not legs. */
  matchedClosingLegs: number
  /** Contracts or shares, not legs. */
  unmatchedClosingLegs: number
  duplicateLegs: number
  legsAddedToUpdates: number
  legsAddedToNewTrades: number
  tradesCreated: number
  reviewTradesCreated: number
  totalTradesCreated: number
  tradesUpdated: number
  reviewLegs: number
}

/** Where an import comes from. */
export type ImportContext = {
  fileName?: string
  fileSize?: number
  batchId?: string | null
  /** Broker name shown in messages. */
  sourceLabel?: string
}

/** What the payload builders return and the apply functions store. */
export type ImportResult = {
  newTrades: ImportedTrade[]
  /** Legs to add to existing trades, by trade id. */
  updates: Map<string, ImportLeg[]>
  stats: ImportStats
  batchId: string | null
  reviewTradeIds: string[]
}

/** An open position a closing leg can be matched to. */
export type PositionMatchEntry<T = EnrichedTrade> = {
  trade: T
  remaining: number
}

export type PositionMatchResult = {
  matched: Array<{ trade: EnrichedTrade; quantity: number }>
  unmatched: number
}

/** The last import, as shown in the summary panel. */
export type ImportSummary = {
  timestamp: Date
  fileName: string
  batchId: string | null
  stats: Partial<ImportStats>
  reviewTradeIds: string[]
  mergedTrades: number
}

/** Input of updateImportSummary; missing fields get defaults. */
export type ImportSummaryDetails = Partial<Omit<ImportSummary, 'timestamp'>> & {
  timestamp?: Date | string | number
}

/** One entry in the import activity log. */
export type ImportLogEntry = {
  timestamp: Date
  type: 'info' | 'success' | 'error'
  message: string
}
