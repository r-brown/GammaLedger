// Keeping the prices in the tables up to date: the timer and each table's turn.

import { isCancelledError, PRIORITY, type RequestScheduler } from '../request-scheduler'
import type { EnrichedTrade } from '@types-gl/trade'
import type { CachedQuoteEntry, FinnhubState, LiveQuote, QuoteEntry } from '@types-gl/integrations'
import { type QuotesMap, tickerOf, type TradeLike, updateLiveTradeSnapshotFromQuote } from './live-trade'
import type { QuoteCellOptions } from './price-cell'
import { getRequestScheduler, isQuoteScopeVisible, QUOTE_SCOPE, SCOPE_REQUIRED_VIEW } from './requests'

interface PriceRefreshContext {
    finnhub: FinnhubState
    trades: EnrichedTrade[]
    currentView: string
    activeQuoteEntries: QuotesMap
    assignedPositionsQuoteEntries?: QuotesMap
    creditPlaybookQuoteEntries?: QuotesMap
    quoteRefreshKeys: string[]
    quoteRefreshCursor: number
    quoteRefreshIntervalId: ReturnType<typeof setInterval> | null
    quotePnlRefreshTimerId: ReturnType<typeof setTimeout> | null
    autoRefreshIntervalMs: number
    assignedPositionsQuoteCursor: number
    creditPlaybookQuoteCursor: number
    creditPlaybookQuoteCycleKeys: Set<string>
    creditPlaybookQuotePauseUntil: number
    creditPlaybookQuoteRefreshSuppressed: boolean
    creditPlaybookNeedsRefresh: boolean
    getCurrentPrice(ticker: string, options?: { forceRefresh?: boolean; scope?: string; priority?: number }): Promise<LiveQuote>
    getCachedQuote(ticker: string): CachedQuoteEntry | null
    // Refresh schedule
    computeAutoRefreshInterval(): number
    rebuildQuoteRefreshSchedule(): void
    startQuoteAutoRefreshIfNeeded(): void
    stopQuoteAutoRefresh(): void
    refreshActivePositionsQuotes(options?: RefreshOptions): void
    refreshAssignedPositionsQuotes(options?: RefreshOptions): void
    refreshCreditPlaybookQuotes(options?: RefreshOptions & { manual?: boolean }): void
    // Tables and views
    populateQuoteCell(cell: HTMLElement | null, trade: TradeLike, row: HTMLElement | null, options?: QuoteCellOptions): void
    updateAssignedPositionMetrics(entry: QuoteEntry, quote: LiveQuote): void
    updateCreditPlaybookView(): void
    syncCreditPlaybookQuoteRefreshStatus(): void
    updateDashboard(): void
    // Positions
    enrichTradeData(trade: TradeLike): EnrichedTrade
    isClosedStatus(status: unknown): boolean
    isPmccTrade(trade: TradeLike): boolean
    getTradeOpenStockShares(trade: TradeLike): number
    getTradeShortShares(trade: TradeLike): number
    getNetOpenLongCallContracts(trade: TradeLike): number
}

interface RefreshOptions { force?: boolean; immediate?: boolean; prime?: boolean }

const CREDIT_PLAYBOOK_QUOTE_CYCLE_PAUSE_MS = 5 * 60 * 1000;

/** Scopes that are cancelled when their view closes, in cancellation order. */
const VIEW_BOUND_SCOPES: string[] = Object.keys(SCOPE_REQUIRED_VIEW);

/**
 * Cancels every view-bound scope that is not currently on screen, then primes
 * the one that is. Called on each view switch: queued work for the view the
 * user just left is dropped and its in-flight fetches aborted, so the newly
 * opened view gets the whole per-minute budget immediately.
 */
export function syncQuoteScopesToActiveView(this: PriceRefreshContext): void {
    const scheduler: RequestScheduler = getRequestScheduler.call(this);
    VIEW_BOUND_SCOPES.forEach((scope) => {
        if (!isQuoteScopeVisible.call(this, scope)) scheduler.cancelScope(scope);
    });

    if (this.currentView === 'dashboard') {
        this.refreshActivePositionsQuotes({ prime: true });
        this.refreshAssignedPositionsQuotes({ prime: true });
    } else if (this.currentView === 'credit-playbook') {
        this.refreshCreditPlaybookQuotes({ prime: true });
    }
}

export function getQuoteEntryKey(this: PriceRefreshContext, trade: TradeLike) {
    if (!trade || typeof trade !== 'object') {
        return 'unknown';
    }

    const candidateId = trade.id ?? trade.tradeId ?? trade.uid ?? trade.uniqueId;
    if (candidateId !== undefined && candidateId !== null && candidateId !== '') {
        return `id:${candidateId}`;
    }

    const ticker = tickerOf(trade);
    const entryDate = trade.openedDate || '';
    const strike = trade.strikePrice || '';
    return `fallback:${ticker}|${entryDate}|${strike}`;
}

export function rebuildQuoteRefreshSchedule(this: PriceRefreshContext) {
    if (!(this.activeQuoteEntries instanceof Map)) {
        this.activeQuoteEntries = new Map();
    }

    // Prioritize entries by state:
    // - High priority: no price yet, errors, rate-limited, unavailable
    // - Low priority: has valid price (ready state)
    const priorityGroups = {
        highPriority: [] as string[],
        lowPriority: [] as string[]
    };

    this.activeQuoteEntries.forEach((entry: QuoteEntry, key: string) => {
        const state = entry.cell?.dataset?.priceState;
        // High priority: idle, error, loading, refreshing, or no state
        // This includes rate-limited, unavailable, and any other error conditions
        if (!state || state === 'idle' || state === 'error' || state === 'loading' || state === 'refreshing') {
            priorityGroups.highPriority.push(key);
        } else {
            // Low priority: ready state (has valid price)
            priorityGroups.lowPriority.push(key);
        }
    });

    // Build schedule with high priority first
    this.quoteRefreshKeys = [...priorityGroups.highPriority, ...priorityGroups.lowPriority];
    this.quoteRefreshCursor = 0;
}

export function startQuoteAutoRefreshIfNeeded(this: PriceRefreshContext) {
    // Only refresh quotes for the currently active view to reduce API calls
    if (!(this.activeQuoteEntries instanceof Map)) {
        this.activeQuoteEntries = new Map();
    }
    
    if (!(this.creditPlaybookQuoteEntries instanceof Map)) {
        this.creditPlaybookQuoteEntries = new Map();
    }

    if (!(this.assignedPositionsQuoteEntries instanceof Map)) {
        this.assignedPositionsQuoteEntries = new Map();
    }

    // Determine which views are active based on currentView
    const isDashboardView = this.currentView === 'dashboard';
    const isCreditPlaybookView = this.currentView === 'credit-playbook';

    // Count entries only for active views
    const activePositionsCount = isDashboardView ? this.activeQuoteEntries.size : 0;
    const assignedPositionsCount = isDashboardView ? this.assignedPositionsQuoteEntries.size : 0;
    const creditPlaybookCount = isCreditPlaybookView ? this.creditPlaybookQuoteEntries.size : 0;
    const totalEntries = activePositionsCount + assignedPositionsCount + creditPlaybookCount;
    
    if (totalEntries === 0) {
        this.stopQuoteAutoRefresh();
        return;
    }

    const desiredInterval = this.computeAutoRefreshInterval();
    if (desiredInterval !== this.autoRefreshIntervalMs) {
        this.autoRefreshIntervalMs = desiredInterval;
        this.stopQuoteAutoRefresh();
    }

    if (this.quoteRefreshIntervalId) {
        return;
    }

    // Cycle between active sources based on current view
    let cycleIndex = 0;

    this.quoteRefreshIntervalId = setInterval(() => {
        // Re-check current view each interval (view may have changed)
        const isCurrentlyDashboard = this.currentView === 'dashboard';
        const isCurrentlyCreditPlaybook = this.currentView === 'credit-playbook';

        // Build sources list based on current view
        const sources: Array<{ refresh: () => void }> = [];

        if (isCurrentlyDashboard) {
            if (this.activeQuoteEntries.size > 0) {
                sources.push({ refresh: () => this.refreshActivePositionsQuotes({ force: true }) });
            }
            if (this.assignedPositionsQuoteEntries?.size) {
                sources.push({ refresh: () => this.refreshAssignedPositionsQuotes({ force: true }) });
            }
        } else if (isCurrentlyCreditPlaybook) {
            if (this.creditPlaybookQuoteEntries?.size) {
                sources.push({ refresh: () => this.refreshCreditPlaybookQuotes({ force: true }) });
            }
        }

        if (sources.length === 0) {
            // No active sources for current view, but don't stop - view might change
            return;
        }

        // Cycle through available sources
        sources[cycleIndex % sources.length].refresh();
        cycleIndex++;
    }, this.autoRefreshIntervalMs);
}

export function stopQuoteAutoRefresh(this: PriceRefreshContext) {
    if (this.quoteRefreshIntervalId) {
        clearInterval(this.quoteRefreshIntervalId);
        this.quoteRefreshIntervalId = null;
    }

    if (this.activeQuoteEntries?.size === 0) {
        this.quoteRefreshKeys = [];
        this.quoteRefreshCursor = 0;
    }
}

export function restartQuoteRefreshWithNewRate(this: PriceRefreshContext) {
    // The scheduler owns the per-minute budget — keep it in step with the
    // user's new setting before recomputing the polling cadence.
    getRequestScheduler.call(this);

    // Force recalculation of the refresh interval
    this.autoRefreshIntervalMs = this.computeAutoRefreshInterval();
    
    // Stop current refresh timer
    this.stopQuoteAutoRefresh();
    
    // Restart with new interval if there are entries to refresh
    const totalEntries = (this.activeQuoteEntries?.size || 0) + 
                        (this.creditPlaybookQuoteEntries?.size || 0) + 
                        (this.assignedPositionsQuoteEntries?.size || 0);
    
    if (totalEntries > 0) {
        this.startQuoteAutoRefreshIfNeeded();
    }
}

/**
 * Enqueues every entry of a scope that has no price yet, letting the scheduler's
 * pool and rate limiter govern the pace. This is the "fill the table now" path
 * used on table build and view activation.
 *
 * WHY NOT force: a rebuild re-renders rows that already hold a fresh cached
 * quote. Priming respects the cache, so a rebuild costs zero API calls for the
 * tickers it already knows and spends the budget only on genuinely empty cells.
 */
/**
 * Fetches one entry's quote. Renders straight into the entry's cell when that
 * cell is on screen; otherwise still fetches, which warms the shared quote cache
 * and updates the live trade snapshot.
 *
 * WHY THE CELL IS OPTIONAL: AG Grid virtualises columns, so a table wide enough
 * to push its price column out of the viewport never instantiates those cells.
 * Tying the fetch to the cell meant such a table silently showed no prices at
 * all — and the value is wanted regardless, because it feeds P&L snapshots and
 * must be there the moment the column scrolls into view.
 */
function refreshQuoteEntry(
    this: PriceRefreshContext,
    entry: QuoteEntry,
    scope: string,
    { force = false, priority }: { force?: boolean; priority?: number } = {}
): boolean {
    const { trade } = entry;
    const ticker = tickerOf(trade);
    if (!trade || !ticker) return false;

    const cell = entry.cell as HTMLElement | null;
    if (cell?.isConnected) {
        const hasPrice = cell.dataset.priceState === 'ready';
        this.populateQuoteCell(cell, trade, entry.row ?? null, {
            forceRefresh: force,
            silentIfCached: !force,
            suppressLoadingText: hasPrice,
            scope,
            priority: priority ?? (hasPrice ? PRIORITY.VISIBLE_REFRESH : PRIORITY.VISIBLE_EMPTY)
        });
        return true;
    }

    if (!force && this.getCachedQuote(ticker)) return true;
    this.getCurrentPrice(ticker, {
        forceRefresh: force,
        scope,
        priority: priority ?? PRIORITY.VISIBLE_EMPTY
    }).catch(() => undefined);
    return true;
}

function primeQuoteEntries(
    this: PriceRefreshContext,
    entries: QuotesMap | undefined,
    scope: string
): void {
    if (!(entries instanceof Map) || entries.size === 0) return;
    if (!isQuoteScopeVisible.call(this, scope)) return;

    for (const [key, entry] of [...entries.entries()]) {
        const cell = entry?.cell as HTMLElement | null | undefined;
        // A detached cell means the column is not rendered right now, not that
        // the row is gone — clear the stale element and keep fetching.
        if (cell && !cell.isConnected) entry.cell = null;
        if (!refreshQuoteEntry.call(this, entry, scope)) {
            entries.delete(key);
        }
    }
}

export function refreshActivePositionsQuotes(this: PriceRefreshContext, { force = false, immediate = false, prime = false }: RefreshOptions = {}) {
    // Process ONE Active Positions quote per call to respect rate limits
    // Called by unified auto-refresh timer that alternates between tables
    if (!(this.activeQuoteEntries instanceof Map) || this.activeQuoteEntries.size === 0) {
        this.stopQuoteAutoRefresh();
        return;
    }

    // Dashboard is not on screen — its rows are stale DOM behind another view.
    if (!isQuoteScopeVisible.call(this, QUOTE_SCOPE.ACTIVE_POSITIONS)) {
        return;
    }

    if (prime) {
        primeQuoteEntries.call(this, this.activeQuoteEntries, QUOTE_SCOPE.ACTIVE_POSITIONS);
        return;
    }

    if (!Array.isArray(this.quoteRefreshKeys) || this.quoteRefreshKeys.length === 0) {
        this.rebuildQuoteRefreshSchedule();
    }

    if (this.quoteRefreshKeys.length === 0) {
        this.stopQuoteAutoRefresh();
        return;
    }

    let attempts = 0;
    const maxAttempts = this.quoteRefreshKeys.length;

    while (attempts < maxAttempts && this.quoteRefreshKeys.length > 0) {
        const normalizedCursor = this.quoteRefreshCursor % this.quoteRefreshKeys.length;
        const key = this.quoteRefreshKeys[normalizedCursor];
        const entry = this.activeQuoteEntries.get(key);

        this.quoteRefreshCursor = (normalizedCursor + 1) % this.quoteRefreshKeys.length;
        attempts += 1;

        if (!entry?.trade || !entry.cell?.isConnected) {
            this.activeQuoteEntries.delete(key);
            this.quoteRefreshKeys.splice(normalizedCursor, 1);
            if (this.quoteRefreshKeys.length === 0) {
                this.stopQuoteAutoRefresh();
                return;
            }
            continue;
        }

        this.populateQuoteCell(entry.cell, entry.trade, entry.row ?? null, {
            forceRefresh: force,
            silentIfCached: !force,
            suppressLoadingText: !immediate,
            scope: QUOTE_SCOPE.ACTIVE_POSITIONS,
            priority: PRIORITY.VISIBLE_REFRESH
        });
        return;
    }

    if (this.activeQuoteEntries.size === 0) {
        this.stopQuoteAutoRefresh();
    }
}

export function refreshAssignedPositionsQuotes(this: PriceRefreshContext, { force = false, immediate = false, prime = false }: RefreshOptions = {}) {
    // Process ONE Assigned Positions quote per call to respect rate limits
    // Called by unified auto-refresh timer that alternates between tables
    if (!(this.assignedPositionsQuoteEntries instanceof Map) || this.assignedPositionsQuoteEntries.size === 0) {
        return;
    }

    if (!isQuoteScopeVisible.call(this, QUOTE_SCOPE.ASSIGNED_POSITIONS)) {
        return;
    }

    // Table rebuilds replace assignedPositionsQuoteEntries with a fresh Map on
    // every quote update (see updateAssignedPositionsTable), which resets every
    // cell back to "no price". Without a cursor that survives that replacement,
    // scanning from the start of the Map on every call re-selects row 1 (or 2)
    // forever and rows further down are never reached — persist the cursor on
    // `this` (like quoteRefreshCursor/creditPlaybookQuoteCursor) instead.
    const entries: Array<[string, QuoteEntry]> = [];
    for (const [key, entry] of this.assignedPositionsQuoteEntries.entries()) {
        if (!entry || !entry.key) {
            this.assignedPositionsQuoteEntries.delete(key);
            continue;
        }
        entries.push([key, entry]);
    }

    if (entries.length === 0) {
        return;
    }

    if (!Number.isInteger(this.assignedPositionsQuoteCursor)) {
        this.assignedPositionsQuoteCursor = 0;
    }

    const hasNoPrice = (entry: QuoteEntry) => {
        const marketValueText = entry.marketValueCell?.textContent || '';
        return !marketValueText || marketValueText === '—' || marketValueText === 'Loading…';
    };

    if (prime) {
        entries.forEach(([, entry]) => {
            if (!hasNoPrice(entry)) return;
            fetchAssignedPositionQuote.call(this, entry, false, PRIORITY.VISIBLE_EMPTY);
        });
        return;
    }

    const startIndex = this.assignedPositionsQuoteCursor % entries.length;
    let selectedIndex = -1;

    // First pass: look for the next high-priority entry (no price yet, errors, rate-limited)
    for (let offset = 0; offset < entries.length; offset += 1) {
        const index = (startIndex + offset) % entries.length;
        if (hasNoPrice(entries[index][1])) {
            selectedIndex = index;
            break;
        }
    }

    // Second pass: if every entry already has a price, just take the next one in rotation
    if (selectedIndex === -1) {
        selectedIndex = startIndex;
    }

    const [keyToRefresh, entryToRefresh] = entries[selectedIndex];
    this.assignedPositionsQuoteCursor = (selectedIndex + 1) % entries.length;

    // Process one entry per refresh cycle
    if (entryToRefresh) {
        if (!fetchAssignedPositionQuote.call(this, entryToRefresh, force, PRIORITY.VISIBLE_REFRESH)) {
            this.assignedPositionsQuoteEntries.delete(keyToRefresh);
        }
    }
}

/**
 * Fetches one assigned-position quote and pushes it into that row's metric
 * cells. Returns false when the entry has no usable ticker (caller drops it).
 */
function fetchAssignedPositionQuote(
    this: PriceRefreshContext,
    entry: QuoteEntry,
    force: boolean,
    priority: number
): boolean {
    const { trade } = entry;
    const ticker = tickerOf(trade);
    if (!trade || !ticker) return false;

    this.getCurrentPrice(ticker, {
        forceRefresh: force,
        scope: QUOTE_SCOPE.ASSIGNED_POSITIONS,
        priority
    })
        .then((quote: LiveQuote) => {
            updateLiveTradeSnapshotFromQuote.call(this, entry.trade, quote);
            this.updateAssignedPositionMetrics(entry, quote);
        })
        .catch((error: unknown) => {
            // A view switch cancelled this — keep whatever the row already shows.
            if (isCancelledError(error)) return;
            // Mark as needing refresh on next cycle
            if (entry.currentPriceCell) {
                entry.currentPriceCell.textContent = '—';
            }
            if (entry.marketValueCell) {
                entry.marketValueCell.textContent = '—';
            }
            if (entry.unrealizedGLCell) {
                entry.unrealizedGLCell.textContent = '—';
                entry.unrealizedGLCell.classList.remove('pl-positive', 'pl-negative', 'pl-neutral');
            }
        });
    return true;
}

export function refreshCreditPlaybookQuotes(this: PriceRefreshContext, { force = false, immediate = false, manual = false, prime = false }: RefreshOptions & { manual?: boolean } = {}) {
    // Process ONE Credit Playbook quote per call to respect rate limits
    // Called by unified auto-refresh timer that alternates between tables
    if (!(this.creditPlaybookQuoteEntries instanceof Map) || this.creditPlaybookQuoteEntries.size === 0) {
        return;
    }

    if (!isQuoteScopeVisible.call(this, QUOTE_SCOPE.CREDIT_PLAYBOOK)) {
        return;
    }

    if (prime) {
        primeQuoteEntries.call(this, this.creditPlaybookQuoteEntries, QUOTE_SCOPE.CREDIT_PLAYBOOK);
        return;
    }

    const now = Date.now();
    if (manual) {
        this.creditPlaybookQuotePauseUntil = 0;
        this.creditPlaybookQuoteCursor = 0;
        this.creditPlaybookQuoteCycleKeys.clear();
    } else if (this.creditPlaybookQuotePauseUntil > now) {
        if (typeof this.syncCreditPlaybookQuoteRefreshStatus === 'function') {
            this.syncCreditPlaybookQuoteRefreshStatus();
        }
        return;
    }

    if (typeof this.syncCreditPlaybookQuoteRefreshStatus === 'function') {
        this.syncCreditPlaybookQuoteRefreshStatus();
    }

    // Find one entry to refresh, prioritizing by state. An entry whose cell is
    // absent or detached is kept: that only means AG Grid has not rendered the
    // Current Price column (it is virtualised out at normal window widths), and
    // the quote is still wanted for the cache and the P&L snapshot.
    const entries: Array<[string, QuoteEntry]> = [];
    for (const [key, entry] of this.creditPlaybookQuoteEntries.entries()) {
        if (!entry || !entry.trade?.ticker) {
            this.creditPlaybookQuoteEntries.delete(key);
            this.creditPlaybookQuoteCycleKeys.delete(key);
            continue;
        }
        if (entry.cell && !entry.cell.isConnected) entry.cell = null;
        entries.push([key, entry]);
    }

    if (entries.length === 0) {
        this.stopQuoteAutoRefresh();
        return;
    }

    const currentKeys = new Set(entries.map(([key]) => key));
    for (const key of this.creditPlaybookQuoteCycleKeys) {
        if (!currentKeys.has(key)) {
            this.creditPlaybookQuoteCycleKeys.delete(key);
        }
    }

    const startIndex = this.creditPlaybookQuoteCursor % entries.length;
    const findEntry = (predicate: (entry: QuoteEntry) => boolean): [string, QuoteEntry, number] | null => {
        for (let offset = 0; offset < entries.length; offset += 1) {
            const index = (startIndex + offset) % entries.length;
            const [key, entry] = entries[index];
            if (!this.creditPlaybookQuoteCycleKeys.has(key) && predicate(entry)) {
                return [key, entry, index];
            }
        }
        return null;
    };

    let selected = findEntry((entry) => {
        // No cell rendered → judge by the cache instead of the DOM.
        if (!entry.cell) {
            return !this.getCachedQuote(tickerOf(entry.trade));
        }
        const state = entry.cell?.dataset?.priceState;
        return !state || state === 'idle' || state === 'error' || state === 'loading' || state === 'refreshing';
    });

    // First pass: look for high-priority entries (no price yet, errors, rate-limited, unavailable)
    // If every unprocessed entry is already ready, continue the same cursor-based pass.
    if (!selected) {
        selected = findEntry(() => true);
    }

    if (!selected) {
        this.creditPlaybookQuotePauseUntil = now + CREDIT_PLAYBOOK_QUOTE_CYCLE_PAUSE_MS;
        this.creditPlaybookQuoteCycleKeys.clear();
        if (typeof this.syncCreditPlaybookQuoteRefreshStatus === 'function') {
            this.syncCreditPlaybookQuoteRefreshStatus();
        }
        return;
    }

    const [keyToRefresh, entryToRefresh, selectedIndex] = selected;
    this.creditPlaybookQuoteCycleKeys.add(keyToRefresh);
    this.creditPlaybookQuoteCursor = (selectedIndex + 1) % entries.length;

    if (this.creditPlaybookQuoteCycleKeys.size >= entries.length) {
        this.creditPlaybookQuotePauseUntil = now + CREDIT_PLAYBOOK_QUOTE_CYCLE_PAUSE_MS;
        this.creditPlaybookQuoteCycleKeys.clear();
        if (typeof this.syncCreditPlaybookQuoteRefreshStatus === 'function') {
            this.syncCreditPlaybookQuoteRefreshStatus();
        }
    }

    // Process one entry per refresh cycle
    refreshQuoteEntry.call(this, entryToRefresh, QUOTE_SCOPE.CREDIT_PLAYBOOK, {
        force,
        priority: PRIORITY.VISIBLE_REFRESH
    });

    // Stop auto-refresh if no more entries
    if (this.creditPlaybookQuoteEntries.size === 0) {
        this.stopQuoteAutoRefresh();
    }
}
