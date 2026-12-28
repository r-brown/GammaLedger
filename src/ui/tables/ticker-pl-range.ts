// src/ui/tables/ticker-pl-range.ts — range-scoped realized overlay for the
// Ticker P&L view.
//
// WHY LEG-LEVEL: filtering whole trades by closedDate misattributes a trade
// closed in August whose contracts ended in July. realizedByDate carries the
// date each contract ended and each share sale, so the window filter is applied
// there, and the performance-trend chart reads the same amounts.
//
// Unrealized is NEVER scoped: GammaLedger stores no historical position marks,
// so the only honest answer for any window is the current mark.

import { normalizeTickerKey } from '@calculations/stats.js'
import type { TickerPLRow } from '@types-gl/stats'

interface TradeLike { ticker?: unknown }

interface RangeScopeContext {
  trades: TradeLike[]
  cumulativePLRange: string
  summarizeLegRealization(trade: TradeLike | null | undefined): { realizedByDate: Map<string, number>; dividendsByDate: Map<string, number> }
  getCumulativePLRangeWindow(range: string): { start: Date | null; end: Date | null }
}

/** Header suffix for the active range. '' for ALL (header stays plain 'Realized'). */
export function rangeLabelFor(range: string): string {
    const normalized = String(range).toUpperCase()
    return normalized === 'ALL' ? '' : ` (${normalized})`
}

/** 'YYYY-MM-DD' from a Date's LOCAL calendar fields. Using toISOString() here
 *  would shift the window by a day for any non-UTC offset, because the range
 *  window is built from local midnight / local end-of-day. */
function dayKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * Replace each row's realized figures with the portion realized inside the
 * active range window. Returns rows re-sorted by |totalPL| desc.
 * For the ALL range the input is returned unchanged, preserving the
 * reconciliation invariant asserted against calculateAdvancedStats.
 */
export function scopeRealizedToRange(
    this: RangeScopeContext,
    rows: TickerPLRow[]
): TickerPLRow[] {
    const { start, end } = this.getCumulativePLRangeWindow(this.cumulativePLRange)
    if (!start && !end) return rows

    const startKey = start ? dayKey(start) : ''
    const endKey = end ? dayKey(end) : '9999-12-31'
    const inWindow = (date: string) => Boolean(date) && date >= startKey && date <= endKey

    const inRangeByTicker = new Map<string, number>()
    const dividendsByTicker = new Map<string, number>()
    const add = (map: Map<string, number>, ticker: string, amount: number) => {
        map.set(ticker, (map.get(ticker) ?? 0) + amount)
    }

    for (const trade of this.trades) {
        const ticker = normalizeTickerKey(trade.ticker)
        const { realizedByDate, dividendsByDate } = this.summarizeLegRealization(trade)
        for (const [date, amount] of realizedByDate) {
            if (inWindow(date)) add(inRangeByTicker, ticker, amount)
        }
        for (const [date, amount] of dividendsByDate) {
            if (inWindow(date)) add(dividendsByTicker, ticker, amount)
        }
    }

    return rows
        .map(row => {
            const realizedPL = inRangeByTicker.get(row.ticker) ?? 0
            const totalPL = realizedPL + row.unrealizedPL
            return {
                ...row,
                realizedPL,
                dividends: dividendsByTicker.get(row.ticker) ?? 0,
                closedPL: realizedPL,
                openRealizedPL: 0,
                totalPL,
                returnOnCapital: row.capitalDeployed > 0 ? totalPL / row.capitalDeployed : null,
            }
        })
        .sort((a, b) => Math.abs(b.totalPL) - Math.abs(a.totalPL))
}
