// Showing a price, or why there is none, in a table cell.

import { isCancelledError, PRIORITY } from '../request-scheduler'
import { toFiniteNumber } from '@utils/formatting'
import type { EnrichedTrade } from '@types-gl/trade'
import type { AIStatusVariant, CachedQuoteEntry, FinnhubState, LiveQuote, SchwabState } from '@types-gl/integrations'
import { tickerOf, type TradeLike, updateLiveTradeSnapshotFromQuote } from './live-trade'
import { isQuoteScopeVisible, QUOTE_SCOPE } from './requests'

interface PriceCellContext {
    finnhub: FinnhubState
    schwab: Pick<SchwabState, 'vault' | 'automaticRefresh' | 'quoteCache'>
    trades: EnrichedTrade[]
    currentView: string
    quotePnlRefreshTimerId: ReturnType<typeof setTimeout> | null
    creditPlaybookQuoteRefreshSuppressed: boolean
    creditPlaybookNeedsRefresh: boolean
    formatCurrency(amount: unknown): string
    formatNumber(value: unknown, options?: { decimals?: number; useGrouping?: boolean }): string | null
    updateFinnhubStatus(message: string, variant?: AIStatusVariant, autoClearMs?: number): void
    isSchwabQuoteStale(capturedAt: string): boolean
    getCurrentPrice(ticker: string, options?: { forceRefresh?: boolean; scope?: string; priority?: number }): Promise<LiveQuote>
    getCachedQuote(ticker: string): CachedQuoteEntry | null
    getQuoteChangePercent(quote: LiveQuote): number | null
    getQuoteChangeValue(quote: LiveQuote): number | null
    getQuoteErrorMessage(error: unknown): string
    renderQuoteValue(cell: HTMLElement | null, row: HTMLElement | null, trade: TradeLike, quote: LiveQuote): void
    setQuoteCellError(cell: HTMLElement | null, row: HTMLElement | null, trade: TradeLike, message: string): void
    applyPositionHighlight(row: HTMLElement | null, trade: TradeLike, currentPrice: number | null): void
    updateItmHighlight(row: HTMLElement | null, trade: TradeLike, currentPrice: number | null): void
    updateCreditPlaybookView(): void
    updateDashboard(): void
    refreshPositionResults?(): void
    // Positions
    enrichTradeData(trade: TradeLike): EnrichedTrade
    isClosedStatus(status: unknown): boolean
    isPmccTrade(trade: TradeLike): boolean
    getTradeOpenStockShares(trade: TradeLike): number
    getTradeShortShares(trade: TradeLike): number
    getNetOpenLongCallContracts(trade: TradeLike): number
}

export interface QuoteCellOptions {
    forceRefresh?: boolean
    deferNetworkFetch?: boolean
    silentIfCached?: boolean
    suppressLoadingText?: boolean
    scope?: string
    priority?: number
}

export function populateQuoteCell(this: PriceCellContext, cell: HTMLElement | null, trade: TradeLike, row: HTMLElement | null, options: QuoteCellOptions = {}) {
    const {
        forceRefresh = false,
        deferNetworkFetch = false,
        silentIfCached = false,
        suppressLoadingText = false,
        scope = QUOTE_SCOPE.MANUAL,
        priority = PRIORITY.VISIBLE_EMPTY
    } = options;
    if (!cell) {
        return;
    }

    const ticker = tickerOf(trade);
    if (!ticker) {
        cell.dataset.priceState = 'idle';
        cell.textContent = '—';
        cell.classList.remove('quote-error');
        return;
    }

    const schwabCached = this.schwab?.quoteCache?.get?.(ticker);
    if (schwabCached) {
        this.renderQuoteValue(cell, row, trade, {
            price: schwabCached.price,
            fetchedAt: schwabCached.capturedAt,
            provider: 'Schwab',
            providerTimestamp: schwabCached.providerTimestamp
        });
        return;
    }
    const cached = forceRefresh ? null : this.getCachedQuote(ticker);
    if (cached) {
        this.renderQuoteValue(cell, row, trade, cached.value);
        return;
    }
    if (!this.finnhub.apiKey && !(this.schwab?.vault && this.schwab?.automaticRefresh)) {
        cell.dataset.priceState = 'error';
        this.setQuoteCellError(cell, row, trade, 'Set API key');
        const lastStatus = this.finnhub.lastStatus?.message;
        if (lastStatus !== 'Add your Finnhub API key to load live prices.') {
            this.updateFinnhubStatus('Add your Finnhub API key to load live prices.', 'neutral', 6000);
        }
        this.updateItmHighlight(row, trade, null);
        return;
    } else {
        const quotesOffStrip = document.getElementById('quotes-off-strip');
        if (quotesOffStrip) {
            quotesOffStrip.hidden = true;
        }
        cell.dataset.priceState = forceRefresh ? 'refreshing' : 'loading';
        if (!forceRefresh && !suppressLoadingText && !silentIfCached) {
            cell.textContent = 'Loading…';
        }
        cell.classList.remove('quote-error');
    }

    if ((!this.finnhub.apiKey && !(this.schwab?.vault && this.schwab?.automaticRefresh)) || deferNetworkFetch) {
        return;
    }

    // Hidden views never spend the per-minute budget. Anything cached above has
    // already rendered; the rest waits until the view is opened and primed.
    if (!isQuoteScopeVisible.call(this, scope)) {
        cell.dataset.priceState = 'idle';
        return;
    }

    this.getCurrentPrice(ticker, { forceRefresh, scope, priority })
        .then((quote: LiveQuote) => {
            if (!cell.isConnected) {
                return;
            }
            this.renderQuoteValue(cell, row, trade, quote);
        })
        .catch((error: unknown) => {
            if (!cell.isConnected) {
                return;
            }
            // Cancelled by a view switch — leave the cell as-is so it does not
            // flash an error the user never caused.
            if (isCancelledError(error)) {
                if (cell.dataset.priceState !== 'ready') cell.dataset.priceState = 'idle';
                return;
            }
            const message = this.getQuoteErrorMessage(error);
            this.setQuoteCellError(cell, row, trade, message);
        });
}

export function renderQuoteValue(this: PriceCellContext, cell: HTMLElement | null, row: HTMLElement | null, trade: TradeLike, quote: LiveQuote) {
    if (!cell) {
        return;
    }
    cell.dataset.priceState = 'ready';
    cell.classList.remove('quote-error');
    const numeric = Number(quote?.price);
    if (!Number.isFinite(numeric)) {
        cell.textContent = '—';
        this.applyPositionHighlight(row, trade, null);
        const agRowNull = cell.closest?.('.ag-row') as HTMLElement | null;
        if (agRowNull) agRowNull.classList.remove('position-itm');
        return;
    }

    const changePercent = this.getQuoteChangePercent(quote);
    const changeValue = this.getQuoteChangeValue(quote);
    const fetchedAt = typeof quote?.fetchedAt === 'string' ? quote.fetchedAt : '';
    const provider = typeof quote?.provider === 'string' ? quote.provider : 'Market data';
    const stale = fetchedAt && typeof this.isSchwabQuoteStale === 'function'
        ? this.isSchwabQuoteStale(fetchedAt)
        : false;

    updateLiveTradeSnapshotFromQuote.call(this, trade, quote);
    this.refreshPositionResults?.();

    cell.innerHTML = '';
    cell.dataset.quoteState = stale ? 'stale' : 'fresh';
    cell.title = fetchedAt
        ? `${provider} quote · Updated ${new Date(fetchedAt).toLocaleString()}${stale ? ' · Stale' : ''}`
        : `${provider} quote`;

    const priceEl = document.createElement('span');
    priceEl.className = 'quote-price';
    priceEl.textContent = this.formatCurrency(numeric);
    cell.appendChild(priceEl);

    if (changePercent !== null) {
        const changeEl = document.createElement('span');
        changeEl.className = 'quote-change';

        const percentMagnitude = Math.abs(changePercent);
        const percentNumber = this.formatNumber(percentMagnitude, { decimals: 2, useGrouping: true })
            ?? percentMagnitude.toFixed(2);
        const percentPrefix = changePercent > 0 ? '+' : changePercent < 0 ? '-' : '';
        const formattedPercent = `${percentPrefix}${percentNumber}%`;
        changeEl.textContent = formattedPercent;

        if (changePercent > 0) {
            changeEl.classList.add('is-up');
        } else if (changePercent < 0) {
            changeEl.classList.add('is-down');
        } else {
            changeEl.classList.add('is-flat');
        }

        if (changeValue !== null) {
            const changeMagnitude = Math.abs(changeValue);
            const changeNumber = this.formatCurrency(changeMagnitude);
            const changePrefix = changeValue > 0 ? '+' : changeValue < 0 ? '-' : '';
            changeEl.title = `${changePrefix}${changeNumber} (${formattedPercent})`;
        }

        cell.appendChild(changeEl);
    }

    if (stale) {
        const staleEl = document.createElement('span');
        staleEl.className = 'quote-age';
        staleEl.textContent = 'Stale';
        cell.appendChild(staleEl);
    }

    this.applyPositionHighlight(row, trade, numeric);

    // Apply ITM class to actual AG Grid row element (rowProxy is detached, cell is connected)
    const agRow = cell.closest?.('.ag-row') as HTMLElement | null;
    if (agRow) {
        agRow.classList.toggle('position-itm', row?.classList?.contains('position-itm') ?? false);
    }
}

export function getQuoteChangePercent(quote: LiveQuote): number | null {
    const percent = toFiniteNumber(quote?.changePercent);
    if (percent !== null) {
        return percent;
    }

    const change = getQuoteChangeValue(quote);
    const previousClose = toFiniteNumber(quote?.previousClose);
    return change !== null && previousClose ? (change / previousClose) * 100 : null;
}

export function getQuoteChangeValue(quote: LiveQuote): number | null {
    const change = toFiniteNumber(quote?.change);
    if (change !== null) {
        return change;
    }

    const price = toFiniteNumber(quote?.price);
    const previousClose = toFiniteNumber(quote?.previousClose);
    return price !== null && previousClose ? price - previousClose : null;
}

export function setQuoteCellError(this: PriceCellContext, cell: HTMLElement | null, row: HTMLElement | null, trade: TradeLike, message: string) {
    if (!cell) {
        return;
    }
    cell.dataset.priceState = 'error';
    cell.classList.add('quote-error');
    const normalizedMessage = (message || '').trim();

    if (normalizedMessage === 'Set API key') {
        // One dismissible strip above the grid explains this; cells stay quiet.
        cell.textContent = '—';
        cell.title = 'Live quotes are off';
        const strip = document.getElementById('quotes-off-strip');
        if (strip && strip.dataset.dismissed !== 'true') {
            strip.hidden = false;
        }
    } else {
        cell.textContent = normalizedMessage || 'Unavailable';
    }
    this.applyPositionHighlight(row, trade, null);
}
