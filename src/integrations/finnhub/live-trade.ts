// Values the open trades again when a new price arrives.

import type { EnrichedTrade } from '@types-gl/trade'
import type { LiveQuote, QuoteEntry } from '@types-gl/integrations'

interface LiveTradeContext {
    trades: EnrichedTrade[]
    currentView: string
    quotePnlRefreshTimerId: ReturnType<typeof setTimeout> | null
    creditPlaybookQuoteRefreshSuppressed: boolean
    creditPlaybookNeedsRefresh: boolean
    updateCreditPlaybookView(): void
    updateDashboard(): void
    // Positions
    enrichTradeData(trade: TradeLike): EnrichedTrade
    isClosedStatus(status: unknown): boolean
    isPmccTrade(trade: TradeLike): boolean
    getTradeOpenStockShares(trade: TradeLike): number
    getTradeShortShares(trade: TradeLike): number
    getNetOpenLongCallContracts(trade: TradeLike): number
}

export type QuotesMap = Map<string, QuoteEntry>

export type TradeLike = Record<string, unknown>

/** The ticker as Finnhub expects it, or '' when the trade has none. */
export function tickerOf(trade: TradeLike | null | undefined): string {
    return String(trade?.ticker || '').trim().toUpperCase();
}

export function updateLiveTradeSnapshotFromQuote(this: LiveTradeContext, quoteTrade: TradeLike | undefined, quote: LiveQuote): void {
    if (!Array.isArray(this.trades) || !quoteTrade || !quote) {
        return;
    }

    const price = Number(quote.price);
    if (!Number.isFinite(price) || price <= 0) {
        return;
    }

    const quoteTradeId = quoteTrade.tradeId ?? quoteTrade.id ?? null;
    const ticker = String(quoteTrade.ticker || '').trim().toUpperCase();
    if (!quoteTradeId && !ticker) {
        return;
    }

    const matches = this.trades.filter((candidate) => {
        if (!candidate || typeof candidate !== 'object' || this.isClosedStatus(candidate.status)) {
            return false;
        }

        const heldShares = Number(this.getTradeOpenStockShares?.(candidate)) || 0;
        const heldLongCalls = this.isPmccTrade?.(candidate)
            ? Number(this.getNetOpenLongCallContracts?.(candidate)) || 0
            : 0;
        const shortShares = Number(this.getTradeShortShares?.(candidate)) || 0;
        if (heldShares <= 0 && heldLongCalls <= 0 && shortShares <= 0) {
            return false;
        }

        if (quoteTradeId) {
            return String(candidate.id ?? '') === String(quoteTradeId);
        }

        return String(candidate.ticker || '').trim().toUpperCase() === ticker;
    });

    if (matches.length === 0) {
        return;
    }

    const fetchedAt = typeof quote.fetchedAt === 'string' && quote.fetchedAt
        ? quote.fetchedAt
        : new Date().toISOString();
    const changedIds = new Set<string>();

    this.trades = this.trades.map((candidate) => {
        if (!matches.includes(candidate)) {
            return candidate;
        }

        const existingPrice = Number(candidate.marketPriceSnapshot);
        if (existingPrice === price && Number.isFinite(candidate.unrealizedPL)) {
            return candidate;
        }

        const refreshed = this.enrichTradeData({
            ...candidate,
            marketPriceSnapshot: price,
            marketPriceSnapshotAt: fetchedAt
        });
        changedIds.add(String(candidate.id ?? `${candidate.ticker}|${candidate.openedDate || ''}`));
        return refreshed;
    });

    if (changedIds.size === 0 || this.quotePnlRefreshTimerId) {
        return;
    }

    this.quotePnlRefreshTimerId = setTimeout(() => {
        this.quotePnlRefreshTimerId = null;

        if (this.currentView === 'credit-playbook' && typeof this.updateCreditPlaybookView === 'function') {
            const wasSuppressed = this.creditPlaybookQuoteRefreshSuppressed;
            this.creditPlaybookQuoteRefreshSuppressed = true;
            try {
                this.updateCreditPlaybookView();
            } finally {
                this.creditPlaybookQuoteRefreshSuppressed = wasSuppressed;
            }
        } else if (this.currentView === 'dashboard' && typeof this.updateDashboard === 'function') {
            this.updateDashboard();
        } else {
            this.creditPlaybookNeedsRefresh = true;
        }
    }, 0);
}
