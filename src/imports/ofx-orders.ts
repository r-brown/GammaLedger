// Orders of an OFX file turned into trades, and their closing orders matched to open positions.

import type {
    EnrichedTrade,
    ImportContext,
    ImportedTrade,
    ImportLeg,
    ImportResult,
    ImportStats,
    ImportTransaction,
    PositionLeg,
    PositionMatchEntry,
    PositionMatchResult
} from '@types-gl'
import { applyImportResult, type ApplyImportContext } from './apply-result'
import { isOpenedAfter, takeFromLeg, type ImportGroup, type OpenedPosition } from './position-keys'

interface OfxOrdersContext extends ApplyImportContext {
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
    initializeAIChat(): void
}

/** The new legs of one order. */
interface ImportOrder {
    ticker: string
    opening: ImportLeg[]
    closing: ImportLeg[]
}

export function buildOfxImportPayload(this: OfxOrdersContext, parsed: { transactions: ImportTransaction[] }, context: ImportContext = {}): ImportResult {
    const { transactions } = parsed;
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
            if (seenExternalIds.has(tx.externalId)) {
                stats.duplicateLegs += 1;
                return;
            }
            seenExternalIds.add(tx.externalId);
            legs.push({ ...leg, importBatchId: batchId });
        });
        if (legs.length) {
            orders.push({
                ticker: group.ticker || 'UNKNOWN',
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
        .reduce((acc, trade) => acc + trade.legs.length, 0);

    return { newTrades, updates, stats, batchId, reviewTradeIds };
}

export function applyOfxImportResult(this: OfxOrdersContext, importResult: ImportResult, context: ImportContext = {}) {
    const fileName = context.fileName || 'OFX file';
    const done = (summary: string) => `OFX import completed: ${summary}.`;
    applyImportResult(this, importResult, context, fileName, {
        updateNote: 'Existing trade updated from OFX import.',
        done,
        doneLog: (summary) => `${done(summary)} Source: ${fileName}.`,
        nothingNew: 'OFX import completed. No changes detected.',
        nothingNewLog: `OFX import from ${fileName} completed with no changes.`
    });
    this.initializeAIChat();
}
