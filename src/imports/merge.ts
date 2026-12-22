// src/imports/merge.js — Wave 7: Trade merge logic.
// Uses the .call(this, …) delegation pattern.

import { parseCalendarDate } from '@utils/dates';

import type { EnrichedTrade, ImportLogEntry, ImportSummary, NormalizedLeg, ToastVariant } from '@types-gl'

interface MergeOptions {
    idPrefix?: string
    notePrefix?: string
    batchId?: string | null
    /** Trade that supplies status and underlying type; by default the first one not imported. */
    baseTrade?: EnrichedTrade
    strategyOverride?: string
    exitReasonOverride?: string
}

interface ImportMergeContext {
    trades: EnrichedTrade[]
    currentFilteredTrades: EnrichedTrade[]
    currentFileName: string | null
    importSummary: ImportSummary | null
    importMergeSelection: Set<string>
    tradeMergeSelection: Set<string>
    tradesMergePanelOpen: boolean

    getImportReviewTrades(): EnrichedTrade[]
    countMergeableTickerGroups(): number
    updateImportMergeButtonState(): void
    approveImportReviewTrade(id: string): void
    discardImportReviewTrade(id: string): void
    editTrade(id: unknown): void
    createMergedTradeFromTrades(trades: EnrichedTrade[], options?: MergeOptions): EnrichedTrade
    buildMergedTradeNote(trades: EnrichedTrade[], prefix?: string): string
    resolveMergedExitReason(trades: EnrichedTrade[]): string
    pruneTradeMergeSelection(): void
    refreshImportMergeList(): void
    refreshTradesMergePanelContents(): void
    syncTradeSelectionCheckboxes(): void
    renderImportSummary(): void
    appendImportLog(entry: Partial<ImportLogEntry>): void

    getDisplayStatus(trade: Record<string, unknown> | null): string
    normalizeTradeStatusInput(status: unknown): string | null
    normalizeUnderlyingType(type: unknown, options?: { fallback?: string }): string
    enrichTradeData(trade: Record<string, unknown>): EnrichedTrade
    saveToStorage(metadata?: Record<string, unknown>): void
    markUnsavedChanges(): void
    updateDashboard(): void
    filterTrades(): void
    updateTradesList?(): void
    escapeHTML(value: unknown): string
    showNotification(message: string, type?: ToastVariant): void
}

export function countMergeableTickerGroups(this: ImportMergeContext) {
    const tickerCounts = new Map<string, number>();
    this.trades.forEach((trade) => {
        if (!trade) return;
        const ticker = (trade.ticker || '').toUpperCase();
        if (!ticker) return;
        // Only consider imported trades (have importSource on at least one leg)
        const isImported = (trade.legs || []).some(
            (leg) => leg.importSource || leg.externalId
        );
        if (!isImported) return;
        tickerCounts.set(ticker, (tickerCounts.get(ticker) || 0) + 1);
    });
    let groups = 0;
    tickerCounts.forEach((count) => {
        if (count >= 2) groups += 1;
    });
    return groups;
}

function importSourceLabel(trade: EnrichedTrade): string {
    const batchId = trade.importBatchId || '';
    if (batchId.startsWith('AI-SCREENSHOT-')) return 'AI Screenshot';
    if (batchId.startsWith('RH-')) return 'Robinhood CSV';
    if (batchId.startsWith('OFX-')) return 'OFX';
    // Fallback: check leg importSource
    const legs = Array.isArray(trade.legs) ? trade.legs : [];
    const legSource = legs.map((l) => l.importSource || '').find(Boolean);
    if (legSource) return legSource;
    return 'Broker Import';
}

function renderLegPreview(legs: NormalizedLeg[], escapeHTML: (v: unknown) => string): string {
    if (!legs.length) return '';
    const items = legs.slice(0, 4).map((leg) => {
        const orderType = leg.orderType || '—';
        const type = leg.type || '';
        const qty = leg.quantity != null ? String(leg.quantity) : '';
        const strike = leg.strike != null ? `$${leg.strike}` : '';
        const exp = leg.expirationDate || '';
        const parts = [orderType, qty, type, strike, exp].filter(Boolean);
        return `<span class="import-merge-card__leg-chip">${escapeHTML(parts.join(' '))}</span>`;
    });
    const more = legs.length > 4 ? `<span class="import-merge-card__leg-chip import-merge-card__leg-chip--more">+${legs.length - 4} more</span>` : '';
    return `<div class="import-merge-card__legs-preview">${items.join('')}${more}</div>`;
}

function isImportedTrade(trade: EnrichedTrade): boolean {
    // Covers pending-review trades and approved imports that still carry an importBatchId
    return Boolean(trade?.importReview) || Boolean(trade?.importBatchId);
}

function orderMergeCandidates(candidates: EnrichedTrade[]): EnrichedTrade[] {
    return candidates
        .map((trade, index) => ({ trade, index }))
        .sort((a, b) => {
            const importRank = Number(isImportedTrade(a.trade)) - Number(isImportedTrade(b.trade));
            return importRank || a.index - b.index;
        })
        .map(({ trade }) => trade);
}

function assignMergedLegIds(legs: NormalizedLeg[], tradeId: string): NormalizedLeg[] {
    return legs.map((leg, index) => ({
        ...leg,
        id: `${tradeId}-L${index + 1}`
    }));
}

export function refreshImportMergeList(this: ImportMergeContext) {
    const container = document.getElementById('import-merge-list');
    const hintElement = document.getElementById('import-merge-hint');
    const hintButton = document.getElementById('import-merge-hint-btn');
    const countBadge = document.getElementById('import-merge-count');
    const reviewTrades: EnrichedTrade[] = this.getImportReviewTrades();

    // Also count same-ticker trade groups that could be merged
    const mergeableTickers = this.countMergeableTickerGroups();
    const totalMergeOpportunities = reviewTrades.length + mergeableTickers;

    if (!reviewTrades.length) {
        this.importMergeSelection.clear();
    } else {
        const presentIds = new Set(reviewTrades.map((trade) => trade.id));
        Array.from(this.importMergeSelection).forEach((id) => {
            if (!presentIds.has(id)) {
                this.importMergeSelection.delete(id);
            }
        });
    }

    if (countBadge) {
        countBadge.textContent = reviewTrades.length > 0 ? String(reviewTrades.length) : '';
    }

    if (hintElement) {
        if (!reviewTrades.length && !mergeableTickers) {
            hintElement.textContent = 'No pending trades. All imports have been reviewed.';
        } else if (reviewTrades.length && mergeableTickers) {
            hintElement.textContent = `${reviewTrades.length} trade${reviewTrades.length === 1 ? '' : 's'} pending review · ${mergeableTickers} ticker group${mergeableTickers === 1 ? '' : 's'} can be merged.`;
        } else if (reviewTrades.length) {
            hintElement.textContent = `${reviewTrades.length} trade${reviewTrades.length === 1 ? '' : 's'} pending review. Approve, edit, merge, or discard each one.`;
        } else {
            hintElement.textContent = `${mergeableTickers} ticker group${mergeableTickers === 1 ? '' : 's'} with multiple trades that could be combined.`;
        }
    }

    // Always keep the hint button enabled
    if (hintButton) {
        (hintButton as HTMLButtonElement).disabled = false;
        (hintButton as HTMLButtonElement).title = mergeableTickers > 0
            ? `Review ${mergeableTickers} potential merge opportunit${mergeableTickers === 1 ? 'y' : 'ies'} on the All Trades page.`
            : 'Open the All Trades page with the Merge Trades panel.';
    }

    if (!container) {
        this.updateImportMergeButtonState();
        return;
    }

    if (!reviewTrades.length) {
        container.innerHTML = '<p class="import-merge__empty">No trades pending review.</p>';
        this.updateImportMergeButtonState();
        return;
    }

    const dateFormatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
    const esc = (v: unknown) => this.escapeHTML(v);

    container.innerHTML = reviewTrades.map((trade) => {
        const isChecked = this.importMergeSelection.has(trade.id);
        const legs = Array.isArray(trade.legs) ? trade.legs : [];
        const rawDate = trade.openedDate || trade.entryDate || '';
        const parsedDate = parseCalendarDate(rawDate);
        const dateLabel = parsedDate ? dateFormatter.format(parsedDate) : '—';
        const source = importSourceLabel(trade);
        const strategy = trade.strategy || '';
        const cardClasses = ['import-merge-card'];
        if (isChecked) cardClasses.push('is-selected');

        const sourceBadgeClass = source === 'AI Screenshot'
            ? 'import-merge-card__source--ai'
            : source === 'Robinhood CSV'
                ? 'import-merge-card__source--robinhood'
                : 'import-merge-card__source--broker';

        return `
            <div class="${esc(cardClasses.join(' '))}" data-trade-id="${esc(trade.id)}">
                <label class="import-merge-card__label">
                    <input type="checkbox" name="trade-select" value="${esc(trade.id)}" ${isChecked ? 'checked' : ''} aria-label="Select ${esc(trade.ticker || trade.id)} for bulk action" />
                    <div class="import-merge-card__content">
                        <div class="import-merge-card__header">
                            <span class="import-merge-card__ticker">${esc(trade.ticker || '—')}</span>
                            <span class="import-merge-card__source ${esc(sourceBadgeClass)}">${esc(source)}</span>
                            <span class="import-merge-card__legs">${legs.length} leg${legs.length === 1 ? '' : 's'}</span>
                            <span class="import-merge-card__date">${esc(dateLabel)}</span>
                        </div>
                        ${strategy && strategy !== 'Import Review' ? `<div class="import-merge-card__strategy">${esc(strategy)}</div>` : ''}
                        ${renderLegPreview(legs, esc)}
                    </div>
                </label>
                <div class="import-merge-card__actions">
                    <button type="button" class="btn btn--xs btn--primary import-merge-card__approve" data-trade-id="${esc(trade.id)}" title="Approve — add to portfolio as-is">Approve</button>
                    <button type="button" class="btn btn--xs btn--secondary import-merge-card__edit" data-trade-id="${esc(trade.id)}" title="Edit trade details before approving">Edit</button>
                    <button type="button" class="btn btn--xs btn--danger import-merge-card__discard" data-trade-id="${esc(trade.id)}" title="Discard — remove from import queue">Discard</button>
                </div>
            </div>
        `;
    }).join('');

    container.querySelectorAll('input[type="checkbox"]').forEach((input) => {
        input.addEventListener('change', (event) => {
            const checkbox = event.target as HTMLInputElement;
            const value = checkbox.value;
            if (!value) return;
            if (checkbox.checked) {
                this.importMergeSelection.add(value);
            } else {
                this.importMergeSelection.delete(value);
            }
            const card = checkbox.closest('.import-merge-card');
            if (card) card.classList.toggle('is-selected', checkbox.checked);
            this.updateImportMergeButtonState();
        });
    });

    container.querySelectorAll('.import-merge-card__approve').forEach((btn) => {
        btn.addEventListener('click', (event) => {
            event.preventDefault();
            const id = (btn as HTMLElement).dataset.tradeId;
            if (id) this.approveImportReviewTrade(id);
        });
    });

    container.querySelectorAll('.import-merge-card__edit').forEach((btn) => {
        btn.addEventListener('click', (event) => {
            event.preventDefault();
            const id = (btn as HTMLElement).dataset.tradeId;
            if (id) this.editTrade(id);
        });
    });

    container.querySelectorAll('.import-merge-card__discard').forEach((btn) => {
        btn.addEventListener('click', (event) => {
            event.preventDefault();
            const id = (btn as HTMLElement).dataset.tradeId;
            if (id) this.discardImportReviewTrade(id);
        });
    });

    this.updateImportMergeButtonState();
}

export function updateImportMergeButtonState(this: ImportMergeContext) {
    const mergeButton = document.getElementById('import-merge-btn');
    const approveButton = document.getElementById('import-approve-selected');
    const discardButton = document.getElementById('import-discard-selected');

    const count = this.importMergeSelection.size;

    if (mergeButton) {
        (mergeButton as HTMLButtonElement).disabled = count < 2;
        mergeButton.textContent = count >= 2 ? `Merge ${count} Trades` : 'Merge Selected';
    }
    if (approveButton) {
        (approveButton as HTMLButtonElement).disabled = count === 0;
        approveButton.textContent = count > 0 ? `Approve ${count}` : 'Approve Selected';
    }
    if (discardButton) {
        (discardButton as HTMLButtonElement).disabled = count === 0;
        discardButton.textContent = count > 0 ? `Discard ${count}` : 'Discard Selected';
    }
}

export function resolveMergedExitReason(trades: EnrichedTrade[] = []) {
    const reasons = Array.isArray(trades)
        ? trades
            .map((trade) => (trade?.exitReason || '').toString().trim())
            .filter(Boolean)
        : [];

    if (reasons.length === 0) {
        return '';
    }

    const uniqueReasons = Array.from(new Set(reasons));
    if (uniqueReasons.length === 1) {
        return uniqueReasons[0];
    }

    return `${uniqueReasons[0]} (+${uniqueReasons.length - 1} more)`;
}

export function buildMergedTradeNote(trades: EnrichedTrade[] = [], prefix = '') {
    const timestamp = new Date();
    let safePrefix = (prefix || '').toString().trim();
    while (safePrefix.endsWith('.')) {
        safePrefix = safePrefix.slice(0, -1);
    }
    const prefixText = safePrefix ? `${safePrefix}. ` : '';
    const count = Array.isArray(trades) ? trades.length : 0;
    const dateLabel = timestamp.toLocaleDateString('en-US', { dateStyle: 'medium' });
    const timeLabel = timestamp.toLocaleTimeString('en-US', { timeStyle: 'short' });
    const header = `${prefixText}Merged ${count} trade${count === 1 ? '' : 's'} on ${dateLabel} at ${timeLabel}.`;
    const idLine = `Source trades: ${trades.map((trade) => trade.id).join(', ')}.`;
    const priorNotes = trades
        .map((trade) => (trade.notes || '').trim())
        .filter(Boolean);

    if (!priorNotes.length) {
        return `${header} ${idLine}`;
    }

    return `${header} ${idLine}\n\n${priorNotes.join('\n\n')}`;
}

export function createMergedTradeFromTrades(this: ImportMergeContext, trades: EnrichedTrade[] = [], options: MergeOptions = {}) {
    const candidates: EnrichedTrade[] = Array.isArray(trades)
        ? trades.filter((trade) => trade && Array.isArray(trade.legs) && trade.legs.length > 0)
        : [];

    if (candidates.length < 2) {
        throw new Error('At least two trades with legs are required to merge.');
    }

    const tickerSet = new Set(
        candidates
            .map((trade) => (trade.ticker || '').toUpperCase())
            .filter(Boolean)
    );

    if (tickerSet.size > 1) {
        throw new Error('Trades must share the same ticker before merging.');
    }

    const orderedCandidates = orderMergeCandidates(candidates);
    const idPrefix = options.idPrefix || 'MERGED';
    const mergedId = `${idPrefix}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const mergedLegs: NormalizedLeg[] = [];
    let batchId = typeof options.batchId === 'string' ? options.batchId : null;

    orderedCandidates.forEach((trade) => {
        if (!batchId && trade.importBatchId) {
            batchId = trade.importBatchId;
        }
        (trade.legs || []).forEach((leg) => {
            if (!leg) {
                return;
            }
            const clone = { ...leg };
            if (batchId && !clone.importBatchId) {
                clone.importBatchId = batchId;
            }
            mergedLegs.push(clone);
        });
    });

    if (!mergedLegs.length) {
        throw new Error('No legs were found to merge.');
    }

    const sequencedLegs = assignMergedLegIds(mergedLegs, mergedId);
    const baseTrade = (options.baseTrade || orderedCandidates.find((trade) => !isImportedTrade(trade)) || orderedCandidates[0]);
    const ticker = tickerSet.size ? Array.from(tickerSet)[0] : 'UNKNOWN';

    const strategyOverride = options.strategyOverride && options.strategyOverride.toString().trim();
    const strategyCandidates = orderedCandidates
        .map((trade) => (trade.strategy || '').toString().trim())
        .filter(Boolean);
    const preferredStrategy = strategyCandidates.find((value) => value && value !== 'Import Review' && value !== 'Imported Multi-Leg');
    const fallbackStrategy = strategyCandidates[0] || 'Imported Multi-Leg';
    const strategy = strategyOverride || preferredStrategy || fallbackStrategy;

    const normalizedUnderlying = this.normalizeUnderlyingType(baseTrade?.underlyingType, { fallback: 'Stock' });
    const manualStatus = this.normalizeTradeStatusInput(baseTrade?.statusOverride);

    const mergedTrade = this.enrichTradeData({
        id: mergedId,
        ticker,
        strategy,
        status: baseTrade?.status || 'Open',
        statusOverride: manualStatus || null,
        notes: this.buildMergedTradeNote(orderedCandidates, options.notePrefix || ''),
        legs: sequencedLegs,
        importBatchId: batchId || null,
        importReview: false,
        exitReason: options.exitReasonOverride || this.resolveMergedExitReason(orderedCandidates),
        underlyingType: normalizedUnderlying
    });

    return mergedTrade;
}

export function mergeSelectedImportTrades(this: ImportMergeContext) {
    const selectedIds = Array.from(this.importMergeSelection);
    if (selectedIds.length < 2) {
        this.showNotification('Select at least two review trades to merge.', 'info');
        return;
    }

    const tradesToMerge = selectedIds
        .map((id) => this.trades.find((trade) => trade.id === id))
        .filter((trade): trade is EnrichedTrade => Boolean(trade));

    if (tradesToMerge.length < 2) {
        this.showNotification('Unable to locate all selected trades. Refresh the list and try again.', 'error');
        this.refreshImportMergeList();
        return;
    }

    let mergedTrade;
    try {
        mergedTrade = this.createMergedTradeFromTrades(tradesToMerge, {
            idPrefix: 'IMP-MERGED',
            notePrefix: 'Import review merge'
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.showNotification(message, 'error');
        return;
    }

    const removalSet = new Set(tradesToMerge.map((trade) => trade.id));
    this.trades = this.trades.filter((trade) => !removalSet.has(trade.id));
    this.trades.push(mergedTrade);

    if (this.importSummary) {
        this.importSummary.mergedTrades = (this.importSummary.mergedTrades || 0) + 1;
        if (Array.isArray(this.importSummary.reviewTradeIds)) {
            this.importSummary.reviewTradeIds = this.importSummary.reviewTradeIds.filter((id) => !removalSet.has(id));
        }
    }

    this.importMergeSelection.clear();
    tradesToMerge.forEach((trade) => this.tradeMergeSelection.delete(trade.id));
    this.saveToStorage({ fileName: this.currentFileName });
    this.markUnsavedChanges();
    this.updateDashboard();
    if (typeof this.updateTradesList === 'function') {
        this.updateTradesList();
    }

    const ticker = mergedTrade.ticker || 'Trade';
    this.appendImportLog({
        type: 'success',
        message: `Merged ${tradesToMerge.length} review trades into a ${mergedTrade.legsCount}-leg trade for ${ticker}.`,
        timestamp: new Date()
    });
    this.showNotification('Review trades merged into a single multi-leg trade.', 'success');

    this.renderImportSummary();
    this.refreshImportMergeList();
this.refreshTradesMergePanelContents();
}

export function mergeSelectedTradesFromList(this: ImportMergeContext) {
    const selectedIds = Array.from(this.tradeMergeSelection);
    if (selectedIds.length < 2) {
        this.showNotification('Select at least two trades to merge.', 'info');
        return;
    }

    const tradesToMerge = selectedIds
        .map((id) => this.trades.find((trade) => trade.id === id))
        .filter((trade): trade is EnrichedTrade => Boolean(trade));

    if (tradesToMerge.length < 2) {
        this.showNotification('Unable to locate all selected trades. Refresh the table and try again.', 'error');
        this.pruneTradeMergeSelection();
        return;
    }

    const tickerSet = new Set(
        tradesToMerge
            .map((trade) => (trade.ticker || '').toUpperCase())
            .filter(Boolean)
    );

    if (tickerSet.size !== 1) {
        this.showNotification('Trades must share the same ticker before merging.', 'error');
        return;
    }

    const ticker = Array.from(tickerSet)[0];
    const totalLegs = tradesToMerge.reduce((acc, trade) => acc + ((trade.legs || []).length || 0), 0);
    const statuses = Array.from(new Set(tradesToMerge.map((trade) => this.getDisplayStatus(trade)))).filter(Boolean);
    const entryDates = tradesToMerge
        .map((trade) => parseCalendarDate(trade.openedDate || trade.entryDate))
        .filter((date: unknown): date is Date => date instanceof Date && !Number.isNaN(date.getTime()))
        .sort((a: Date, b: Date) => a.getTime() - b.getTime());
const dateFormatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
    const entryRange = entryDates.length
        ? `${dateFormatter.format(entryDates[0])} - ${dateFormatter.format(entryDates[entryDates.length - 1])}`
        : 'N/A';
    const netOpenContracts = tradesToMerge.reduce((acc, trade) => acc + Math.max(0, Number(trade.openContracts) || 0), 0);

    const confirmMessage = [
        `Merge ${tradesToMerge.length} trades for ${ticker}?`,
        `Total legs: ${totalLegs}`,
        `Status mix: ${statuses.join(', ') || 'N/A'}`,
        `Entry range: ${entryRange}`,
        `Open contracts (net): ${netOpenContracts}`,
        'The original trades will be replaced by a single multi-leg trade.',
        'Continue?'
    ].join('\n');

    if (!window.confirm(confirmMessage)) {
        return;
    }

    let mergedTrade;
    try {
        mergedTrade = this.createMergedTradeFromTrades(tradesToMerge, {
            idPrefix: 'MANUAL-MERGED',
            notePrefix: 'Manual merge'
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.showNotification(message, 'error');
        return;
    }

    const removalSet = new Set(tradesToMerge.map((trade) => trade.id));
    this.trades = this.trades.filter((trade) => !removalSet.has(trade.id));
    this.trades.push(mergedTrade);

    if (this.importSummary) {
        this.importSummary.mergedTrades = (this.importSummary.mergedTrades || 0) + 1;
    }

    this.tradeMergeSelection.clear();
    this.saveToStorage({ fileName: this.currentFileName });
    this.markUnsavedChanges();
    this.filterTrades();
    this.updateDashboard();
    this.renderImportSummary();
    this.refreshImportMergeList();

    this.appendImportLog({
        type: 'success',
        message: `Merged ${tradesToMerge.length} trades into a ${mergedTrade.legsCount}-leg trade for ${mergedTrade.ticker}.`,
        timestamp: new Date()
    });
    this.showNotification(`Merged ${tradesToMerge.length} trades for ${mergedTrade.ticker}.`, 'success');
}

export function renderTradeMergeSelectionSummary(this: ImportMergeContext) {
    const summary = document.getElementById('trades-merge-summary');
    if (!summary) {
        return;
    }

    const selectedIds = Array.from(this.tradeMergeSelection);
    if (!selectedIds.length) {
        summary.textContent = 'Select two or more trades with the same ticker to enable merging.';
        return;
    }

    const selectedTrades = selectedIds
        .map((id) => this.trades.find((trade) => trade.id === id))
        .filter((trade): trade is EnrichedTrade => Boolean(trade));

    if (!selectedTrades.length) {
        this.tradeMergeSelection.clear();
        summary.textContent = 'Select two or more trades with the same ticker to enable merging.';
        return;
    }

    const tickers = Array.from(new Set(selectedTrades.map((trade) => (trade.ticker || '').toUpperCase()).filter(Boolean)));
    const totalLegs = selectedTrades.reduce((acc, trade) => acc + ((trade.legs || []).length || 0), 0);
    const statuses = Array.from(new Set(selectedTrades.map((trade) => this.getDisplayStatus(trade)))).filter(Boolean);
    const parts = [
        `<strong>${this.escapeHTML(`${selectedTrades.length} trade${selectedTrades.length === 1 ? '' : 's'} selected`)}</strong>`,
        tickers.length ? `<span>${this.escapeHTML(tickers.length === 1 ? `Ticker: ${tickers[0]}` : `Tickers: ${tickers.join(', ')}`)}</span>` : '',
        `<span>${this.escapeHTML(`Total legs: ${totalLegs}`)}</span>`,
        statuses.length ? `<span>${this.escapeHTML(`Status mix: ${statuses.join(', ')}`)}</span>` : ''
    ];

    if (tickers.length > 1) {
        parts.push(`<span>${this.escapeHTML('Different tickers selected - merge disabled')}</span>`);
    }

    summary.innerHTML = parts.filter(Boolean).join(' ');
}

export function renderTradeMergeGroups(this: ImportMergeContext, trades: EnrichedTrade[] = this.currentFilteredTrades) {
    const container = document.getElementById('trades-merge-groups');
    if (!container) {
        return;
    }

    const list: EnrichedTrade[] = Array.isArray(trades) ? trades : [];
    const grouped = list.reduce((acc, trade) => {
        const ticker = (trade.ticker || '').toUpperCase();
        if (!ticker) {
            return acc;
        }
        if (!acc.has(ticker)) {
            acc.set(ticker, []);
        }
        acc.get(ticker)!.push(trade);
        return acc;
    }, new Map<string, EnrichedTrade[]>());

    const eligible = Array.from(grouped.entries())
        .filter(([, tradesForTicker]) => tradesForTicker.length >= 2)
        .sort(([a], [b]) => a.localeCompare(b));

    if (!eligible.length) {
        container.innerHTML = '<p class="trades-merge-groups__empty">Need at least two trades sharing a ticker to merge.</p>';
        return;
    }

    container.innerHTML = eligible.map(([ticker, tradesForTicker]) => {
        const selectedCount = tradesForTicker.filter((trade) => this.tradeMergeSelection.has(trade.id)).length;
        const statuses = Array.from(new Set(tradesForTicker.map((trade) => this.getDisplayStatus(trade)))).filter(Boolean);
        const legCount = tradesForTicker.reduce((acc, trade) => acc + ((trade.legs || []).length || 0), 0);
        const allSelected = selectedCount === tradesForTicker.length;
        const remaining = tradesForTicker.length - selectedCount;
        const buttonLabel = allSelected
            ? `Clear ${ticker} selection`
            : remaining === tradesForTicker.length
                ? `Select ${tradesForTicker.length} trades`
                : `Select remaining (${remaining})`;

        return `
            <div class="trades-merge-group" data-ticker="${this.escapeHTML(ticker)}">
                <div class="trades-merge-group__header">
                    <span class="trades-merge-group__ticker">${this.escapeHTML(ticker)}</span>
                    <span class="trades-merge-group__count">${this.escapeHTML(`${tradesForTicker.length} trades • ${legCount} legs`)}</span>
                </div>
                <div class="trades-merge-group__body">
                    ${statuses.length ? `<span>Statuses: ${this.escapeHTML(statuses.join(', '))}</span>` : ''}
                    <span>Selected: ${this.escapeHTML(`${selectedCount}/${tradesForTicker.length}`)}</span>
                </div>
                <div class="trades-merge-group__actions">
                    <button type="button" class="btn btn--sm btn--secondary trades-merge-group__toggle" data-ticker="${this.escapeHTML(ticker)}">${this.escapeHTML(buttonLabel)}</button>
                </div>
            </div>
        `;
    }).join('');

    container.querySelectorAll('.trades-merge-group__toggle').forEach((button) => {
        button.addEventListener('click', (event) => {
            event.preventDefault();
            const ticker = (button.getAttribute('data-ticker') || '').toUpperCase();
            if (!ticker) {
                return;
            }
            const tradesForTicker = (Array.isArray(this.currentFilteredTrades) ? this.currentFilteredTrades : [])
                .filter((trade) => (trade.ticker || '').toUpperCase() === ticker);
            if (!tradesForTicker.length) {
                return;
            }
            const allSelected = tradesForTicker.every((trade) => this.tradeMergeSelection.has(trade.id));
            tradesForTicker.forEach((trade) => {
                if (allSelected) {
                    this.tradeMergeSelection.delete(trade.id);
                } else {
                    this.tradeMergeSelection.add(trade.id);
                }
            });
            this.syncTradeSelectionCheckboxes();
            this.refreshTradesMergePanelContents();
        });
    });
}

export function updateTradesMergeButtonState(this: ImportMergeContext) {
    const mergeButton = document.getElementById('trades-merge-btn') as HTMLButtonElement | null;
    if (!mergeButton) {
        return;
    }

    if (!this.tradesMergePanelOpen) {
        mergeButton.disabled = true;
        mergeButton.textContent = 'Merge Selected Trades';
        mergeButton.title = 'Enable the merge panel to review trade combinations.';
        return;
    }

    const selectedTrades = Array.from(this.tradeMergeSelection)
        .map((id: unknown) => this.trades.find((trade) => trade.id === id))
        .filter((trade): trade is EnrichedTrade => Boolean(trade));

    if (selectedTrades.length < 2) {
        mergeButton.disabled = true;
        mergeButton.textContent = 'Merge Selected Trades';
        mergeButton.title = 'Select at least two trades to merge.';
        return;
    }

    const tickers = new Set(selectedTrades.map((trade) => (trade.ticker || '').toString().toUpperCase()).filter(Boolean));
    if (tickers.size !== 1) {
        mergeButton.disabled = true;
        mergeButton.textContent = 'Merge Selected Trades';
        mergeButton.title = 'Select trades that share the same ticker.';
        return;
    }

    mergeButton.disabled = false;
    mergeButton.textContent = `Merge ${selectedTrades.length} Trades`;
    mergeButton.title = `Merge ${selectedTrades.length} trades for ${Array.from(tickers)[0]}.`;
}

export function pruneTradeMergeSelection(this: ImportMergeContext) {
    if (!(this.tradeMergeSelection instanceof Set) || this.tradeMergeSelection.size === 0) {
        return;
    }

    const existingIds = new Set(this.trades.map((trade) => trade.id));
    let changed = false;
    this.tradeMergeSelection.forEach((id) => {
        if (!existingIds.has(id)) {
            this.tradeMergeSelection.delete(id);
            changed = true;
        }
    });

    if (changed) {
        this.syncTradeSelectionCheckboxes();
        this.refreshTradesMergePanelContents();
    }
}
