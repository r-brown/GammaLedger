// Orders of an OFX file turned into trades, and their closing orders matched to open positions.

import type {
    EnrichedTrade,
    ImportContext,
    ImportedTrade,
    ImportLeg,
    ImportLogEntry,
    ImportResult,
    ImportStats,
    ImportSummaryDetails,
    ImportTransaction,
    PositionLeg,
    PositionMatchEntry,
    PositionMatchResult,
    ToastVariant
} from '@types-gl'
import { isOpenedAfter, takeFromLeg, type ImportGroup, type OpenedPosition } from './position-keys'

interface OfxOrdersContext {
    trades: EnrichedTrade[]
    groupTransactionsForImport(transactions: ImportTransaction[]): Map<string, ImportGroup>
    buildLegFromTransaction(transaction: ImportTransaction): ImportLeg | null
    getLegSide(leg: Record<string, unknown>): string
    sanitizeImportedLeg(leg: ImportLeg): ImportLeg
    inferStrategyFromLegs(legs: ImportLeg[]): string
    composeImportNotes(context: ImportContext, options?: { legCount?: number; hasClosings?: boolean; note?: string }): string
    buildPositionIndex(trades: EnrichedTrade[]): Map<string, PositionMatchEntry[]>
    buildPositionKey(ticker: unknown, leg: PositionLeg | null, options?: { forMatching?: boolean }): string
    consumePositionMatches(index: Map<string, PositionMatchEntry[]>, key: string, leg: PositionLeg | null): PositionMatchResult
    buildExistingExternalIdSet(): Set<string>
    enrichTradeData(trade: Record<string, unknown>): EnrichedTrade
    saveToStorage(): void
    markUnsavedChanges(): void
    updateDashboard(): void
    updateImportSummary(details: ImportSummaryDetails): void
    renderImportSummary(): void
    refreshImportMergeList(): void
    initializeAIChat(): void
    appendImportLog(entry: Partial<ImportLogEntry>): void
    showNotification(message: string, type?: ToastVariant): void
}

/** The new legs of one order. */
interface ImportOrder {
    ticker: string
    opening: ImportLeg[]
    closing: ImportLeg[]
}

export function buildOfxImportPayload(this: OfxOrdersContext, parsed: { transactions: ImportTransaction[] }, context: ImportContext = {}): ImportResult {
    const transactions = Array.isArray(parsed?.transactions) ? parsed.transactions : [];
    const batchId = context.batchId || null;
    const updates = new Map<string, ImportLeg[]>();
    const newTrades: ImportedTrade[] = [];
    const reviewTradeIds: string[] = [];

    const stats: ImportStats = {
        totalTransactions: transactions.length,
        totalGroups: 0,
        openingLegs: 0,
        closingLegs: 0,
        matchedClosingLegs: 0,
        unmatchedClosingLegs: 0,
        duplicateLegs: 0,
        legsAddedToUpdates: 0,
        legsAddedToNewTrades: 0,
        tradesCreated: 0,
        reviewTradesCreated: 0,
        totalTradesCreated: 0,
        tradesUpdated: 0,
        reviewLegs: 0
    };

    if (!transactions.length) {
        return { newTrades, updates, stats, batchId, reviewTradeIds };
    }

    const groups = this.groupTransactionsForImport(transactions);
    const positionIndex = this.buildPositionIndex(this.trades);
    const seenExternalIds = this.buildExistingExternalIdSet();

    stats.totalGroups = groups.size;

    // Each order's new legs, without those imported before.
    const orders: ImportOrder[] = [];
    groups.forEach((group) => {
        const legs: ImportLeg[] = [];
        group.transactions.forEach((tx) => {
            const leg = this.buildLegFromTransaction(tx);
            if (!leg) {
                return;
            }
            if (leg.externalId && seenExternalIds.has(leg.externalId)) {
                stats.duplicateLegs += 1;
                return;
            }
            if (leg.externalId) {
                seenExternalIds.add(leg.externalId);
            }
            if (batchId) {
                leg.importBatchId = batchId;
            }
            legs.push(leg);
        });
        if (legs.length) {
            orders.push({
                ticker: (group.ticker || legs[0].tickerSymbol || '').toUpperCase() || 'UNKNOWN',
                opening: legs.filter((leg) => this.getLegSide(leg) === 'OPEN'),
                closing: legs.filter((leg) => this.getLegSide(leg) === 'CLOSE')
            });
        }
    });

    // Open all positions first: brokers do not all list the oldest order first.
    const openedHere = new Map<string, OpenedPosition[]>();
    orders.forEach(({ ticker, opening, closing }) => {
        stats.openingLegs += opening.length;
        if (!opening.length) {
            return;
        }

        const trade: ImportedTrade = {
            id: `IMP-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
            ticker,
            strategy: this.inferStrategyFromLegs(opening),
            exitReason: '',
            notes: this.composeImportNotes(context, { legCount: opening.length, hasClosings: closing.length > 0 }),
            legs: opening.map((leg) => this.sanitizeImportedLeg(leg)),
            importBatchId: batchId,
            importReview: false
        };
        newTrades.push(trade);
        stats.tradesCreated += 1;
        stats.legsAddedToNewTrades += opening.length;

        opening.forEach((leg) => {
            const key = this.buildPositionKey(ticker, leg);
            const positions = openedHere.get(key) || [];
            const position = positions.find((entry) => entry.trade === trade);
            if (position) {
                position.remaining += leg.quantity;
            } else {
                positions.push({ trade, remaining: leg.quantity, openedOn: leg.executionDate });
            }
            openedHere.set(key, positions);
        });
    });
    openedHere.forEach((positions) => positions.sort((a, b) => a.openedOn.localeCompare(b.openedOn)));

    // Then close them, oldest first: positions already in the journal before those of this file.
    const closings = orders
        .flatMap((order) => order.closing.map((leg) => ({ order, leg })))
        .sort((a, b) => a.leg.executionDate.localeCompare(b.leg.executionDate));
    const unmatched = new Map<ImportOrder, ImportLeg[]>();

    closings.forEach(({ order, leg }) => {
        stats.closingLegs += 1;
        const key = this.buildPositionKey(order.ticker, leg, { forMatching: true });

        const existing = this.consumePositionMatches(positionIndex, key, leg);
        existing.matched.forEach(({ trade, quantity }) => {
            const bucket = updates.get(trade.id) || [];
            bucket.push(this.sanitizeImportedLeg(takeFromLeg(leg, quantity)));
            updates.set(trade.id, bucket);
            stats.legsAddedToUpdates += 1;
            stats.matchedClosingLegs += quantity;
        });

        let remaining = existing.unmatched;
        (openedHere.get(key) || []).forEach((position) => {
            const quantity = Math.min(position.remaining, remaining);
            if (quantity <= 0 || isOpenedAfter(position.openedOn, leg)) {
                return;
            }
            position.trade.legs.push(this.sanitizeImportedLeg(takeFromLeg(leg, quantity)));
            position.remaining -= quantity;
            remaining -= quantity;
            stats.legsAddedToNewTrades += 1;
            stats.matchedClosingLegs += quantity;
        });

        if (remaining > 0) {
            const rest = takeFromLeg(leg, remaining);
            if (remaining < leg.quantity && rest.externalId) {
                rest.externalId = `${rest.externalId}-UNMATCHED`;
            }
            unmatched.set(order, [...(unmatched.get(order) || []), rest]);
            stats.unmatchedClosingLegs += remaining;
        }
    });

    unmatched.forEach((legs, { ticker }) => {
        const reviewId = `IMP-REVIEW-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
        newTrades.push({
            id: reviewId,
            ticker,
            strategy: 'Import Review',
            exitReason: '',
            notes: this.composeImportNotes(context, {
                legCount: legs.length,
                note: 'Review required: closing legs have no matching open position.'
            }),
            legs: legs.map((leg) => this.sanitizeImportedLeg(leg)),
            importBatchId: batchId,
            importReview: true
        });
        reviewTradeIds.push(reviewId);
        stats.reviewTradesCreated += 1;
        stats.legsAddedToNewTrades += legs.length;
    });

    stats.totalTradesCreated = newTrades.length;
    stats.tradesUpdated = updates.size;
    stats.reviewLegs = newTrades
        .filter((trade) => trade.importReview)
        .reduce((acc, trade) => acc + ((trade.legs || []).length), 0);

    return { newTrades, updates, stats, batchId, reviewTradeIds };
}

export function applyOfxImportResult(this: OfxOrdersContext, importResult: ImportResult, context: ImportContext = {}) {
    if (!importResult) {
        return;
    }

    const stats: Partial<ImportStats> = importResult.stats || {};
    const batchId = importResult.batchId || context.batchId || null;
    const reviewTradeIds = Array.isArray(importResult.reviewTradeIds)
        ? importResult.reviewTradeIds.slice()
        : [];

    let created = 0;
    let updated = 0;

    if (importResult.updates instanceof Map) {
        importResult.updates.forEach((legs, tradeId) => {
            if (!Array.isArray(legs) || legs.length === 0) {
                return;
            }

            const index = this.trades.findIndex((trade) => trade.id === tradeId);
            if (index === -1) {
                return;
            }

            const existing = this.trades[index];
            const mergedLegs = [...existing.legs, ...legs.map((leg) => ({ ...leg }))];
            const note = this.composeImportNotes(context, {
                legCount: legs.length,
                note: 'Existing trade updated from OFX import.'
            });

            const updatedTrade = this.enrichTradeData({
                ...existing,
                legs: mergedLegs,
                notes: existing.notes ? `${existing.notes}\n${note}` : note
            });

            this.trades[index] = updatedTrade;
            updated += 1;
        });
    }

    if (Array.isArray(importResult.newTrades)) {
        importResult.newTrades.forEach((tradeData) => {
            if (!tradeData || !Array.isArray(tradeData.legs) || tradeData.legs.length === 0) {
                return;
            }
            if (tradeData.importReview && !reviewTradeIds.includes(tradeData.id)) {
                reviewTradeIds.push(tradeData.id);
            }
            const enriched = this.enrichTradeData(tradeData);
            this.trades.push(enriched);
            created += 1;
        });
    }

    const fileName = context?.fileName || 'OFX file';

    stats.totalTradesCreated = stats.totalTradesCreated ?? created;
    stats.tradesUpdated = updated;
    stats.reviewTradesCreated = stats.reviewTradesCreated ?? reviewTradeIds.length;

    if (created || updated) {
        this.saveToStorage();
        this.markUnsavedChanges();
        this.updateDashboard();

        const segments: string[] = [];
        if (created) {
            segments.push(`${created} new trade${created === 1 ? '' : 's'}`);
        }
        if (updated) {
            segments.push(`${updated} trade${updated === 1 ? '' : 's'} updated`);
        }

        const message = segments.length
            ? `OFX import completed: ${segments.join(', ')}.`
            : 'OFX import completed.';
        this.showNotification(message, 'success');
        this.appendImportLog({
            type: 'success',
            message: `${message} Source: ${fileName}.`,
            timestamp: new Date()
        });
    } else {
        this.showNotification('OFX import completed. No changes detected.', 'info');
        this.appendImportLog({
            type: 'info',
            message: `OFX import from ${fileName} completed with no changes.`,
            timestamp: new Date()
        });
    }

    this.updateImportSummary({
        fileName,
        batchId,
        stats,
        reviewTradeIds,
        timestamp: new Date()
    });
    this.renderImportSummary();
    this.refreshImportMergeList();
    this.initializeAIChat();
}
