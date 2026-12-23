// Orders of a CSV file (Robinhood, Schwab or mapped columns) turned into trades,
// and their closing orders matched to open positions.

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
import { sortKnownOrders, withUniqueIds } from './known-orders'
import { joinCoveredCalls } from './covered-calls'
import { applyImportResult, type ApplyImportContext } from './apply-result'
import { isOpenedAfter, legFromTransaction, takeFromLeg, type OpenedPosition } from './position-keys'

interface CsvOrdersContext extends ApplyImportContext {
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
}

/** The result of one import while it is being put together. */
interface CsvImport {
    context: ImportContext
    batchId: string | null
    updates: Map<string, ImportLeg[]>
    newTrades: ImportedTrade[]
    reviewTradeIds: string[]
    stats: ImportStats
}

const tickerOf = (leg: ImportLeg): string => (leg.tickerSymbol || '').toUpperCase();
const contractsIn = (legs: ImportLeg[]): number => legs.reduce((sum, leg) => sum + leg.quantity, 0);
const isAssignedStock = (leg: ImportLeg): boolean => Boolean(leg.isAssignment) && leg.type === 'STOCK';
const newId = (prefix: string): string => `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
    const groups = new Map<string, T[]>();
    for (const item of items) {
        const key = keyOf(item);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(item);
    }
    return groups;
}

function startImport(transactions: ImportTransaction[], context: ImportContext): CsvImport {
    return {
        context,
        batchId: context.batchId || null,
        updates: new Map(),
        newTrades: [],
        reviewTradeIds: [],
        stats: {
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
        }
    };
}

/** Transactions as legs, without the orders already in the journal. */
function readNewLegs(app: CsvOrdersContext, run: CsvImport, transactions: ImportTransaction[]): { legs: ImportLeg[]; unclear: ImportLeg[] } {
    const legs = transactions
        .map((transaction) => app.buildLegFromRobinhoodTransaction(transaction))
        .filter((leg): leg is ImportLeg => leg !== null)
        .map((leg) => (run.batchId ? { ...leg, importBatchId: run.batchId } : leg));
    const { fresh, known, unclear } = sortKnownOrders(legs, app.trades);
    run.stats.duplicateLegs = known.length;
    const withIds = withUniqueIds([...fresh, ...unclear], app.trades);
    return { legs: withIds.slice(0, fresh.length), unclear: withIds.slice(fresh.length) };
}

/** One new trade per contract, however many orders opened it. Returns the open positions, oldest first. */
function openTrades(app: CsvOrdersContext, run: CsvImport, openingLegs: ImportLeg[]): Map<string, OpenedPosition[]> {
    const positions = new Map<string, OpenedPosition[]>();
    const contracts = groupBy(openingLegs, (leg) => [tickerOf(leg), leg.type, leg.strike || 0, leg.expirationDate].join('|'));
    contracts.forEach((group) => {
        const ticker = tickerOf(group[0]);
        const legs = app.consolidateImportLegs(group);
        const trade: ImportedTrade = {
            id: newId('TRD'),
            ticker,
            strategy: app.inferStrategyFromLegs(legs),
            status: legs.some((leg) => leg.isAssignment) ? 'Assigned' : 'Open',
            notes: app.composeImportNotes(run.context, { legCount: legs.length }),
            legs: legs.map((leg) => app.sanitizeImportedLeg(leg)),
            importBatchId: run.batchId,
            importReview: legs.length > 4
        };
        run.newTrades.push(trade);

        legs.forEach((leg) => {
            const key = app.buildPositionKey(ticker, leg);
            // Without a ticker there is no telling which close belongs to it.
            if (key) positions.set(key, [...(positions.get(key) || []), { trade, remaining: leg.quantity, openedOn: leg.executionDate }]);
        });
    });
    positions.forEach((entries) => entries.sort((a, b) => a.openedOn.localeCompare(b.openedOn)));
    return positions;
}

/**
 * Matches closing legs, oldest first, to positions in the journal and then to those opened in
 * this file. Returns what matches neither.
 */
function closePositions(app: CsvOrdersContext, run: CsvImport, closingLegs: ImportLeg[], openedHere: Map<string, OpenedPosition[]>): ImportLeg[] {
    const { stats, updates } = run;
    const inJournal = app.buildPositionIndex(app.trades);
    const unmatched: ImportLeg[] = [];

    closingLegs.toSorted((a, b) => a.executionDate.localeCompare(b.executionDate)).forEach((leg) => {
        const key = app.buildPositionKey(tickerOf(leg), leg, { forMatching: true });
        const existing = app.consumePositionMatches(inJournal, key, leg);
        existing.matched.forEach(({ trade, quantity }) => {
            const part = app.sanitizeImportedLeg(takeFromLeg(leg, quantity));
            updates.set(trade.id, [...(updates.get(trade.id) || []), part]);
            stats.legsAddedToUpdates += 1;
            stats.matchedClosingLegs += quantity;
        });
        let remaining = existing.unmatched;

        (openedHere.get(key) || []).forEach((position) => {
            const quantity = Math.min(position.remaining, remaining);
            if (quantity <= 0 || isOpenedAfter(position.openedOn, leg)) return;
            position.trade.legs.push(app.sanitizeImportedLeg(takeFromLeg(leg, quantity)));
            position.remaining -= quantity;
            remaining -= quantity;
            stats.matchedClosingLegs += quantity;
        });

        if (remaining > 0) {
            unmatched.push(takeFromLeg(leg, remaining));
            stats.unmatchedClosingLegs += remaining;
        }
    });
    return unmatched;
}

/** Marks the new trades that are fully closed, and counts them all. */
function settleNewTrades(app: CsvOrdersContext, { newTrades, reviewTradeIds, stats }: CsvImport): void {
    newTrades.forEach((trade) => {
        const contractsOn = (side: string): number => contractsIn(trade.legs.filter((leg) => app.getLegSide(leg) === side));
        if (contractsOn('CLOSE') >= contractsOn('OPEN') && trade.status !== 'Assigned') {
            trade.status = 'Closed';
        }
        if (trade.importReview) {
            reviewTradeIds.push(trade.id);
            stats.reviewTradesCreated += 1;
        }
        stats.tradesCreated += 1;
        stats.legsAddedToNewTrades += trade.legs.length;
    });
}

/** Adds closing legs to the new trade each belongs to, if any. Returns the others. */
function joinClosingLegs(app: CsvOrdersContext, { newTrades, stats }: CsvImport, legs: ImportLeg[], belongsTo: (trade: ImportedTrade, leg: ImportLeg) => boolean, onJoined?: (trade: ImportedTrade) => void): ImportLeg[] {
    return legs.filter((leg) => {
        const trade = newTrades.find((entry) => entry.ticker === tickerOf(leg) && belongsTo(entry, leg));
        if (!trade) return true;
        trade.legs.push(app.sanitizeImportedLeg(leg));
        onJoined?.(trade);
        const quantity = contractsIn([leg]);
        stats.matchedClosingLegs += quantity;
        stats.unmatchedClosingLegs = Math.max(0, stats.unmatchedClosingLegs - quantity);
        return false;
    });
}

/** An assigned option without its opening leg belongs to the shares it became. */
const joinAssignedOptions = (app: CsvOrdersContext, run: CsvImport, legs: ImportLeg[]): ImportLeg[] =>
    joinClosingLegs(app, run, legs, (trade, leg) => Boolean(leg.isAssignment) && trade.legs.some(isAssignedStock));

/**
 * A buy-back without its opening leg is almost certainly part of a roll when the same ticker
 * and option type was opened on the same day.
 */
const joinRolls = (app: CsvOrdersContext, run: CsvImport, legs: ImportLeg[]): ImportLeg[] =>
    joinClosingLegs(app, run, legs, (trade, leg) => {
        const { type } = leg;
        return Boolean(leg.executionDate) && type !== 'STOCK' && trade.legs.some((other) =>
            app.getLegSide(other) === 'OPEN' && other.type === type && other.executionDate === leg.executionDate);
    }, (trade) => {
        if (trade.status === 'Open') trade.status = 'Rolling';
    });

/** Merges the other new trades of a ticker, such as covered calls, into the one with its assigned shares. */
function joinWheelTrades(app: CsvOrdersContext, run: CsvImport): void {
    const merged = new Set<ImportedTrade>();
    groupBy(run.newTrades, (trade) => trade.ticker).forEach((trades) => {
        const wheel = trades.find((trade) => trade.legs.some(isAssignedStock));
        if (trades.length < 2 || !wheel) return;

        trades.filter((trade) => trade !== wheel && !trade.importReview).forEach((trade) => {
            wheel.legs.push(...trade.legs);
            merged.add(trade);
        });
        const strategy = app.inferStrategyFromLegs(wheel.legs);
        wheel.strategy = strategy === 'Imported Trade' || strategy === 'Short Call' ? 'Wheel' : strategy;
    });
    run.newTrades = run.newTrades.filter((trade) => !merged.has(trade));
}

function addReviewTrade(app: CsvOrdersContext, run: CsvImport, legs: ImportLeg[], note: string, status?: string): void {
    const id = newId('IMP-REVIEW');
    run.newTrades.push({
        id,
        ticker: tickerOf(legs[0]) || 'UNKNOWN',
        strategy: 'Import Review',
        ...(status ? { status } : {}),
        exitReason: '',
        notes: app.composeImportNotes(run.context, { legCount: legs.length, note }),
        legs: legs.map((leg) => app.sanitizeImportedLeg(leg)),
        importBatchId: run.batchId,
        importReview: true
    });
    run.reviewTradeIds.push(id);
    run.stats.reviewTradesCreated += 1;
    run.stats.legsAddedToNewTrades += legs.length;
}

/** What the user has to decide: closing legs per ticker, and possible duplicates per contract. */
function addReviewTrades(app: CsvOrdersContext, run: CsvImport, unmatched: ImportLeg[], unclear: ImportLeg[]): void {
    groupBy(unmatched, tickerOf).forEach((legs) => addReviewTrade(app, run, legs,
        'Review required: closing legs have no matching open position.', 'Closed'));

    // One review trade per contract, so that each can be approved or discarded on its own
    const contractOf = (leg: ImportLeg): string =>
        [leg.tickerSymbol, leg.type, leg.type === 'STOCK' ? '' : leg.strike, leg.expirationDate, leg.executionDate, leg.orderType].join('|');
    groupBy(unclear, contractOf).forEach((legs) => addReviewTrade(app, run, legs,
        'Review required: this order may already be in your journal with another price, quantity, date or contract. Discard it if so, approve it if it is a separate order.'));
}

export function buildRobinhoodImportPayload(this: CsvOrdersContext, parsed: { transactions: ImportTransaction[] }, context: ImportContext = {}): ImportResult {
    const { transactions } = parsed;
    const run = startImport(transactions, context);

    if (transactions.length) {
        const { legs, unclear } = readNewLegs(this, run, transactions);
        const openingLegs = legs.filter((leg) => this.getLegSide(leg) === 'OPEN');
        // Fills of one closing order become one leg (e.g. BTC 2 + BTC 1 → BTC 3)
        const closingLegs = this.consolidateImportLegs(legs.filter((leg) => this.getLegSide(leg) === 'CLOSE'));
        run.stats.openingLegs = openingLegs.length;
        run.stats.closingLegs = closingLegs.length;

        const openedHere = openTrades(this, run, openingLegs);
        let unmatched = closePositions(this, run, closingLegs, openedHere);
        settleNewTrades(this, run);

        unmatched = joinAssignedOptions(this, run, unmatched);
        unmatched = joinRolls(this, run, unmatched);
        joinWheelTrades(this, run);
        run.newTrades = joinCoveredCalls(run.newTrades, (leg) => this.getLegSide(leg));
        addReviewTrades(this, run, unmatched, unclear);
    }

    const { newTrades, updates, stats, batchId, reviewTradeIds } = run;
    stats.totalTradesCreated = newTrades.length;
    stats.tradesUpdated = updates.size;
    stats.reviewLegs = newTrades
        .filter((trade) => trade.importReview)
        .reduce((count, trade) => count + trade.legs.length, 0);
    return { newTrades, updates, stats, batchId, reviewTradeIds };
}

export function buildLegFromRobinhoodTransaction(this: CsvOrdersContext, transaction: ImportTransaction): ImportLeg | null {
    const leg = legFromTransaction(this, transaction, transaction.importSource || 'Robinhood');
    // The assignment decides the status of the trade.
    return leg && {
        ...leg,
        ...(transaction.isAssignment ? { isAssignment: true } : {}),
        ...(transaction.memo ? { notes: transaction.memo } : {})
    };
}

export function applyRobinhoodImportResult(this: CsvOrdersContext, importResult: ImportResult, context: ImportContext = {}) {
    const broker = context.sourceLabel || 'Robinhood';
    const fileName = context.fileName || `${broker} CSV file`;
    applyImportResult(this, importResult, context, fileName, {
        updateNote: `Existing trade updated from ${broker} CSV import.`,
        done: (summary) => `${broker} import complete: ${summary}.`,
        doneLog: (summary) => `Imported from ${fileName}: ${summary}.`,
        nothingNew: `No new trades or updates found in the ${broker} CSV file.`,
        nothingNewLog: `No new data in ${fileName}. All transactions may already exist.`
    });
}
