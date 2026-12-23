// Orders of a CSV file (Robinhood, Schwab or mapped columns) turned into trades,
// and their closing orders matched to open positions.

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
import { sortKnownOrders, withUniqueIds } from './known-orders'
import { isOpenedAfter, takeFromLeg, type OpenedPosition } from './position-keys'

interface CsvOrdersContext {
    trades: EnrichedTrade[]
    normalizeLegOrderType(orderType: unknown): string
    getLegSide(leg: Record<string, unknown>): string
    buildLegFromRobinhoodTransaction(transaction: ImportTransaction): ImportLeg | null
    consolidateImportLegs(legs: ImportLeg[]): ImportLeg[]
    sanitizeImportedLeg(leg: ImportLeg): ImportLeg
    inferStrategyFromLegs(legs: ImportLeg[]): string
    composeImportNotes(context: ImportContext, options?: { legCount?: number; hasClosings?: boolean; note?: string }): string
    buildPositionIndex(trades: EnrichedTrade[]): Map<string, PositionMatchEntry[]>
    buildPositionKey(ticker: unknown, leg: PositionLeg | null, options?: { forMatching?: boolean }): string
    consumePositionMatches(index: Map<string, PositionMatchEntry[]>, key: string, leg: PositionLeg | null): PositionMatchResult
    enrichTradeData(trade: Record<string, unknown>): EnrichedTrade
    saveToStorage(): void
    markUnsavedChanges(): void
    updateDashboard(): void
    updateImportSummary(details: ImportSummaryDetails): void
    renderImportSummary(): void
    refreshImportMergeList(): void
    appendImportLog(entry: Partial<ImportLogEntry>): void
    showNotification(message: string, type?: ToastVariant): void
}

export function buildRobinhoodImportPayload(this: CsvOrdersContext, parsed: { transactions: ImportTransaction[] }, context: ImportContext = {}): ImportResult {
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

    // Build position index from existing trades for matching closing legs
    const positionIndex = this.buildPositionIndex(this.trades);

    // Convert all transactions to legs, without the orders already in the journal
    const readLegs = transactions
        .map((tx) => this.buildLegFromRobinhoodTransaction(tx))
        .filter((leg): leg is ImportLeg => leg !== null)
        .map((leg) => (batchId ? { ...leg, importBatchId: batchId } : leg));
    const sorted = sortKnownOrders(readLegs, this.trades);
    stats.duplicateLegs = sorted.known.length;
    const newLegs = withUniqueIds([...sorted.fresh, ...sorted.unclear], this.trades);
    const allLegs = newLegs.slice(0, sorted.fresh.length);
    const unclearLegs = newLegs.slice(sorted.fresh.length);

    // Separate into opening and closing legs
    const openingLegs = allLegs.filter((leg) => this.getLegSide(leg) === 'OPEN');
    // Consolidate closing leg split fills (e.g. BTC 2 + BTC 1 → BTC 3)
    const rawClosingLegs = allLegs.filter((leg) => this.getLegSide(leg) === 'CLOSE');
    const closingLegs = this.consolidateImportLegs(rawClosingLegs);

    stats.openingLegs = openingLegs.length;
    stats.closingLegs = closingLegs.length;

    // Group opening legs by position signature (ticker + optionType + strike + expiration)
    // This groups split orders into single trades
    const openingGroups = new Map<string, { ticker: string; legs: ImportLeg[] }>();
    openingLegs.forEach((leg) => {
        const ticker = (leg.tickerSymbol || '').toUpperCase();
        const type = (leg.type || '').toUpperCase();
        const strike = Number(leg.strike) || 0;
        const expiration = leg.expirationDate || '';
        const positionKey = [ticker, type, strike, expiration].join('|');

        if (!openingGroups.has(positionKey)) {
            openingGroups.set(positionKey, { ticker, legs: [] });
        }
        openingGroups.get(positionKey)!.legs.push(leg);
    });

    // Create trades from opening leg groups and build a new position index for matching closing legs
    const newPositionIndex = new Map<string, OpenedPosition[]>();
    const pendingTrades: Array<{ trade: ImportedTrade; consolidatedLegs: ImportLeg[]; ticker: string }> = [];

    openingGroups.forEach((group, positionKey) => {
        const ticker = group.ticker;
        const legs = group.legs;

        // Consolidate legs with same properties (split orders from same trade)
        const consolidatedLegs = this.consolidateImportLegs(legs);

        const tradeId = `TRD-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
        const strategy = this.inferStrategyFromLegs(consolidatedLegs);
        const sanitizedLegs = consolidatedLegs.map((leg) => this.sanitizeImportedLeg(leg));
        const note = this.composeImportNotes(context, { legCount: sanitizedLegs.length });

        // Determine status
        const hasAssignmentLegs = consolidatedLegs.some((leg) => leg.isAssignment);
        const status = hasAssignmentLegs ? 'Assigned' : 'Open';

        const newTrade: ImportedTrade = {
            id: tradeId,
            ticker,
            strategy,
            status,
            notes: note,
            legs: sanitizedLegs,
            importBatchId: batchId,
            importReview: consolidatedLegs.length > 4
        };

        pendingTrades.push({ trade: newTrade, consolidatedLegs, ticker });

        // Add to new position index for matching closing legs
        consolidatedLegs.forEach((leg) => {
            const key = this.buildPositionKey(ticker, leg);
            if (!key) return;
            const quantity = Math.abs(Number(leg.quantity) || 0);
            if (!quantity) return;

            const bucket = newPositionIndex.get(key) || [];
            bucket.push({ trade: newTrade, remaining: quantity, openedOn: leg.executionDate });
            newPositionIndex.set(key, bucket);
        });
    });

    newPositionIndex.forEach((entries) => entries.sort((a, b) => a.openedOn.localeCompare(b.openedOn)));

    // Match closing legs, oldest first, to existing trades and then to newly created trades
    const unmatchedClosingLegs: ImportLeg[] = [];

    [...closingLegs].sort((a, b) => a.executionDate.localeCompare(b.executionDate)).forEach((closingLeg) => {
        const ticker = (closingLeg.tickerSymbol || '').toUpperCase();
        const key = this.buildPositionKey(ticker, closingLeg, { forMatching: true });
        let remainingQty = Math.abs(Number(closingLeg.quantity) || 0);

        // First try to match against existing trades
        const existingMatch = this.consumePositionMatches(positionIndex, key, { ...closingLeg, quantity: remainingQty });

        if (existingMatch.matched.length) {
            existingMatch.matched.forEach((entry) => {
                const targetTrade = entry.trade;
                if (!targetTrade) return;

                const bucket = updates.get(targetTrade.id) || [];
                const legClone = takeFromLeg(closingLeg, entry.quantity);
                if (batchId) legClone.importBatchId = batchId;
                bucket.push(this.sanitizeImportedLeg(legClone));
                updates.set(targetTrade.id, bucket);
                stats.legsAddedToUpdates += 1;
                stats.matchedClosingLegs += entry.quantity;
            });
            remainingQty = existingMatch.unmatched;
        }

        // Then try to match against newly created trades in this import
        if (remainingQty > 0 && newPositionIndex.has(key)) {
            const entries = newPositionIndex.get(key) || [];
            entries.forEach((entry) => {
                if (remainingQty <= 0 || entry.remaining <= 0 || isOpenedAfter(entry.openedOn, closingLeg)) return;
                const matchQty = Math.min(entry.remaining, remainingQty);

                // Add closing leg to the pending trade
                const legClone = takeFromLeg(closingLeg, matchQty);
                if (batchId) legClone.importBatchId = batchId;
                entry.trade.legs.push(this.sanitizeImportedLeg(legClone));

                entry.remaining -= matchQty;
                remainingQty -= matchQty;
                stats.matchedClosingLegs += matchQty;
            });

            // Clean up fully consumed entries
            const filtered = entries.filter((entry) => entry.remaining > 0);
            if (filtered.length > 0) {
                newPositionIndex.set(key, filtered);
            } else {
                newPositionIndex.delete(key);
            }
        }

        // Any remaining unmatched quantity goes to review
        if (remainingQty > 0) {
            const remainder = takeFromLeg(closingLeg, remainingQty);
            if (batchId) remainder.importBatchId = batchId;
            unmatchedClosingLegs.push(remainder);
            stats.unmatchedClosingLegs += remainingQty;
        }
    });

    // Finalize pending trades - update status based on whether they're fully closed
    pendingTrades.forEach(({ trade, consolidatedLegs }) => {
        // Calculate net open contracts
        const openQty = consolidatedLegs.reduce((sum, leg) => sum + Math.abs(Number(leg.quantity) || 0), 0);
        const closeQty = trade.legs.filter((leg) => this.getLegSide(leg) === 'CLOSE')
            .reduce((sum, leg) => sum + Math.abs(Number(leg.quantity) || 0), 0);

        // Update status if all positions are closed
        if (closeQty >= openQty && trade.status !== 'Assigned') {
            trade.status = 'Closed';
        }

        if (trade.importReview) {
            reviewTradeIds.push(trade.id);
            stats.reviewTradesCreated += 1;
        }

        newTrades.push(trade);
        stats.tradesCreated += 1;
        stats.legsAddedToNewTrades += trade.legs.length;
    });

    // --- Post-import merge passes ---

    // Pass 1: Absorb unmatched OASGN closing legs into stock assignment
    // trades for the same ticker so assignment data stays unified.
    {
        const absorbed: ImportLeg[] = [];
        const remaining: ImportLeg[] = [];
        unmatchedClosingLegs.forEach((leg) => {
            if (!leg.isAssignment) {
                remaining.push(leg);
                return;
            }
            const ticker = (leg.tickerSymbol || '').toUpperCase();
            const target = newTrades.find((t) => {
                if ((t.ticker || '').toUpperCase() !== ticker) return false;
                return (t.legs || []).some(
                    (tl) => tl.isAssignment && (tl.type || '').toUpperCase() === 'STOCK'
                );
            });
            if (target) {
                target.legs.push(this.sanitizeImportedLeg(leg));
                absorbed.push(leg);
            } else {
                remaining.push(leg);
            }
        });
        if (absorbed.length) {
            const absorbedQty = absorbed.reduce(
                (s, l) => s + Math.abs(Number(l.quantity) || 0), 0
            );
            stats.matchedClosingLegs += absorbedQty;
            stats.unmatchedClosingLegs = Math.max(0, stats.unmatchedClosingLegs - absorbedQty);
            unmatchedClosingLegs.length = 0;
            unmatchedClosingLegs.push(...remaining);
        }
    }

    // Pass 2: Roll detection — unmatched BTC legs that share the same
    // ticker, execution date, and option type as an STO opening leg in
    // a newly created trade are almost certainly roll transactions.
    // Merge them into the new trade so the position shows as "Rolling".
    {
        const remaining: ImportLeg[] = [];
        unmatchedClosingLegs.forEach((leg) => {
            const ticker = (leg.tickerSymbol || '').toUpperCase();
            const legDate = leg.executionDate || '';
            const legType = (leg.type || '').toUpperCase();
            if (!legDate || !legType || legType === 'STOCK') {
                remaining.push(leg);
                return;
            }
            const target = newTrades.find((t) => {
                if ((t.ticker || '').toUpperCase() !== ticker) return false;
                return (t.legs || []).some((tl) => {
                    const tlType = (tl.type || '').toUpperCase();
                    const tlDate = tl.executionDate || '';
                    return this.getLegSide(tl) === 'OPEN'
                        && tlType === legType
                        && tlDate === legDate;
                });
            });
            if (target) {
                target.legs.push(this.sanitizeImportedLeg(leg));
                if (target.status === 'Open') {
                    target.status = 'Rolling';
                }
                const qty = Math.abs(Number(leg.quantity) || 0);
                stats.matchedClosingLegs += qty;
                stats.unmatchedClosingLegs = Math.max(0, stats.unmatchedClosingLegs - qty);
            } else {
                remaining.push(leg);
            }
        });
        unmatchedClosingLegs.length = 0;
        unmatchedClosingLegs.push(...remaining);
    }

    // Pass 3: Merge stock assignment trades with other same-ticker trades
    // created in this import (e.g. covered calls written on assigned stock).
    {
        const tickerGroups = new Map<string, Array<{ trade: ImportedTrade; idx: number }>>();
        newTrades.forEach((trade, idx) => {
            const tk = (trade.ticker || '').toUpperCase();
            if (!tickerGroups.has(tk)) tickerGroups.set(tk, []);
            tickerGroups.get(tk)!.push({ trade, idx });
        });

        const toRemove = new Set<number>();
        tickerGroups.forEach((entries) => {
            if (entries.length < 2) return;

            // Find the anchor: stock assignment trade
            const anchor = entries.find(({ trade }) =>
                (trade.legs || []).some(
                    (l) => l.isAssignment && (l.type || '').toUpperCase() === 'STOCK'
                )
            );
            if (!anchor) return;

            entries.forEach(({ trade, idx }) => {
                if (trade === anchor.trade) return;
                if (trade.importReview) return;
                // Absorb legs into anchor trade
                (trade.legs || []).forEach((leg) => anchor.trade.legs.push(leg));
                toRemove.add(idx);
            });

            // Re-infer strategy on the merged trade
            const inferred = this.inferStrategyFromLegs(anchor.trade.legs);
            anchor.trade.strategy = (inferred === 'Imported Trade' || inferred === 'Short Call')
                ? 'Wheel'
                : inferred;
        });

        // Remove absorbed trades in reverse index order
        [...toRemove].sort((a, b) => b - a).forEach((i) => newTrades.splice(i, 1));
    }

    const addReviewTrade = (ticker: string, legs: ImportLeg[], note: string, status?: string) => {
        const id = `IMP-REVIEW-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
        newTrades.push({
            id,
            ticker,
            strategy: 'Import Review',
            ...(status ? { status } : {}),
            exitReason: '',
            notes: this.composeImportNotes(context, { legCount: legs.length, note }),
            legs: legs.map((leg) => this.sanitizeImportedLeg(leg)),
            importBatchId: batchId,
            importReview: true
        });
        reviewTradeIds.push(id);
        stats.reviewTradesCreated += 1;
        stats.legsAddedToNewTrades += legs.length;
    };

    // Handle unmatched closing legs - create one review trade per ticker
    if (unmatchedClosingLegs.length > 0) {
        const byTicker = new Map<string, ImportLeg[]>();
        unmatchedClosingLegs.forEach((leg) => {
            const tk = (leg.tickerSymbol || '').toUpperCase() || 'UNKNOWN';
            if (!byTicker.has(tk)) {
                byTicker.set(tk, []);
            }
            byTicker.get(tk)!.push(leg);
        });

        byTicker.forEach((legs, tk) => addReviewTrade(tk, legs, 'Review required: closing legs have no matching open position.', 'Closed'));
    }

    // One review trade per contract, so that each can be approved or discarded on its own
    const unclearGroups = new Map<string, ImportLeg[]>();
    unclearLegs.forEach((leg) => {
        const key = [leg.tickerSymbol, leg.type, leg.type === 'STOCK' ? '' : leg.strike, leg.expirationDate, leg.executionDate, leg.orderType].join('|');
        unclearGroups.set(key, [...(unclearGroups.get(key) || []), leg]);
    });
    unclearGroups.forEach((legs) => addReviewTrade(
        legs[0].tickerSymbol || 'UNKNOWN', legs,
        'Review required: this order may already be in your journal with another price, quantity, date or contract. Discard it if so, approve it if it is a separate order.'
    ));

    stats.totalTradesCreated = newTrades.length;
    stats.tradesUpdated = updates.size;
    stats.reviewLegs = newTrades
        .filter((trade) => trade.importReview)
        .reduce((acc, trade) => acc + ((trade.legs || []).length), 0);

    return { newTrades, updates, stats, batchId, reviewTradeIds };
}

export function buildLegFromRobinhoodTransaction(this: CsvOrdersContext, transaction: ImportTransaction): ImportLeg | null {
    if (!transaction) {
        return null;
    }

    const quantity = Math.abs(Number(transaction.quantity) || 0);
    if (!quantity) {
        return null;
    }

    const type = transaction.optionType || (transaction.category === 'STOCK' ? 'STOCK' : 'UNKNOWN');

    const leg: ImportLeg = {
        id: transaction.externalId ? `EXT-${transaction.externalId}` : `LEG-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        orderType: this.normalizeLegOrderType(transaction.orderType),
        type,
        quantity,
        multiplier: transaction.multiplier || (type === 'STOCK' ? 1 : 100),
        executionDate: transaction.tradeDate || '',
        expirationDate: transaction.expiration || '',
        strike: Number.isFinite(Number(transaction.strike)) ? Number(transaction.strike) : null,
        premium: Number.isFinite(Number(transaction.price)) ? Number(transaction.price) : 0,
        fees: Number.isFinite(Number(transaction.fees)) ? Number(transaction.fees) : 0,
        underlyingPrice: null,
        externalId: transaction.externalId || null,
        importGroupId: transaction.groupKey || null,
        importSource: transaction.importSource || 'Robinhood',
        tickerSymbol: (transaction.underlying || transaction.ticker || '').toUpperCase()
    };

    // Preserve assignment flag for status determination
    if (transaction.isAssignment) {
        leg.isAssignment = true;
    }

    // Preserve memo if present
    if (transaction.memo) {
        leg.notes = transaction.memo;
    }

    return leg;
}

export function applyRobinhoodImportResult(this: CsvOrdersContext, importResult: ImportResult, context: ImportContext = {}) {
    if (!importResult) {
        return;
    }

    const stats: Partial<ImportStats> = importResult.stats || {};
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
                note: `Existing trade updated from ${context.sourceLabel || 'Robinhood'} CSV import.`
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

    const sourceLabel = context?.sourceLabel || 'Robinhood';
    const fileName = context?.fileName || `${sourceLabel} CSV file`;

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

        const summary = segments.join(', ');
        this.showNotification(`${sourceLabel} import complete: ${summary}.`, 'success');
        this.appendImportLog({
            type: 'success',
            message: `Imported from ${fileName}: ${summary}.`,
            timestamp: new Date()
        });
    } else {
        this.showNotification(`No new trades or updates found in the ${sourceLabel} CSV file.`, 'info');
        this.appendImportLog({
            type: 'info',
            message: `No new data in ${fileName}. All transactions may already exist.`,
            timestamp: new Date()
        });
    }

    this.updateImportSummary({ fileName, batchId: importResult.batchId || context.batchId, stats, reviewTradeIds });
    this.renderImportSummary();
    this.refreshImportMergeList();
}
