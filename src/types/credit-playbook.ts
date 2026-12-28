/** One row of the Credit Playbook table: a leg, a spread, or a whole position. */
export interface LegPair {
  tradeId?: string
  ticker?: string
  strategy?: string
  type?: string
  strike?: number | string
  isOpen?: boolean
  isAssigned?: boolean
  wasAssigned?: boolean
  isRolling?: boolean
  isExpired?: boolean
  expiredWithoutClose?: boolean
  isCreditAggregate?: boolean
  aggregateKind?: 'wheel' | 'covered-call' | 'cash-secured-put'
  heldShares?: number
  openCallContracts?: number
  realizedOptionPL?: number
  unrealizedOptionPL?: number
  hasRealizedOptionActivity?: boolean
  childPairs?: LegPair[]
  trade?: Record<string, unknown>
  _isDetailRow?: boolean
  _parentPair?: LegPair
  quantity?: number
  pricePerContract?: number
  fees?: number
  premium?: number
  optionPL?: number
  stockPL?: number
  realizedStockPL?: number
  unrealizedStockPL?: number
  /** Dividends of the whole trade, on one of its rows. */
  dividendPL?: number
  /** Null for an open position without a price. */
  allInPL?: number | null
  pl?: number | null
  isUnpriced?: boolean
  roi?: number | null
  dte?: number | null
  entryDate?: Date | null
  expirationDate?: unknown
  exitDate?: Date | null
  daysHeld?: number | null
  currentPrice?: number
  /** Capital at risk of the whole trade, repeated on each of its rows; null when the loss has no limit. */
  capital?: number | null
  [key: string]: unknown
}

/** A trade as the Credit Playbook sees it, before it is split into rows. */
export interface CreditPlaybookEntry {
  trade: Record<string, unknown>
  ticker: string
  strategy: string
  dte: number | null
  premium: number
  capitalAtRisk: number | null
  contracts: number
  expirationLabel: string
  summary: Record<string, unknown>
  [key: string]: unknown
}
