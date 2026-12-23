// src/imports/position-keys.js — Wave 7: Position key building for trade matching.
// Uses the .call(this, …) delegation pattern.

import type { EnrichedTrade, ImportContext, ImportedTrade, ImportLeg, ImportTransaction, PositionLeg, PositionMatchEntry, PositionMatchResult } from '@types-gl'

interface PositionKeysContext {
    trades: EnrichedTrade[]
    getLegAction(leg: Record<string, unknown>): string
    getLegSide(leg: Record<string, unknown>): string
    normalizeLegOrderType(orderType: unknown): string
    normalizeLegType(type: unknown): string
    parseOfxDate(value: unknown): Date | null
    buildPositionKey(ticker: unknown, leg: PositionLeg | null, options?: { forMatching?: boolean }): string
}

/** Transactions of one order. */
export interface ImportGroup {
    key: string
    ticker: string
    transactions: ImportTransaction[]
}

export function buildPositionKey(this: PositionKeysContext, ticker: unknown, leg: PositionLeg | null, options: { forMatching?: boolean } = {}) {
    const symbol = String(ticker || '').trim().toUpperCase();
    const type = String(leg?.type || '').trim().toUpperCase();
    if (!leg || !symbol || !type) {
        return '';
    }

    // Determine position direction based on the underlying position, not the action
    // For closing legs, we need to match the position they're closing
    const side = this.getLegSide(leg);
    const action = this.getLegAction(leg);
    
    let direction;
    if (options.forMatching && side === 'CLOSE') {
        // For closing legs when matching, invert the direction to find the position
        // BTC (Buy to Close) closes a short position -> look for 'short'
        // STC (Sell to Close) closes a long position -> look for 'long'
        direction = action === 'BUY' ? 'short' : 'long';
    } else {
        // For opening legs or general use, direction follows the action
        direction = action === 'SELL' ? 'short' : 'long';
    }

    if (type === 'STOCK') {
        return [symbol, type, direction].join('|');
    }

    return [symbol, type, Number(leg.strike) || 0, String(leg.expirationDate || '').trim(), direction].join('|');
}

/** The leg of an order, or null when the order has no quantity. */
export function legFromTransaction(app: { normalizeLegOrderType(orderType: unknown): string }, transaction: ImportTransaction, source: string): ImportLeg | null {
    if (!transaction.quantity) {
        return null;
    }
    return {
        id: `EXT-${transaction.externalId}`,
        orderType: app.normalizeLegOrderType(transaction.orderType),
        type: transaction.optionType || 'STOCK',
        quantity: transaction.quantity,
        multiplier: transaction.multiplier,
        executionDate: transaction.tradeDate,
        expirationDate: transaction.expiration,
        strike: transaction.strike,
        premium: transaction.price,
        fees: transaction.fees,
        underlyingPrice: null,
        externalId: transaction.externalId,
        importGroupId: transaction.groupKey,
        importSource: source,
        tickerSymbol: transaction.underlying
    };
}

export function buildLegFromTransaction(this: PositionKeysContext, transaction: ImportTransaction): ImportLeg | null {
    return legFromTransaction(this, transaction, 'OFX');
}

export function consolidateImportLegs(legs: ImportLeg[] = []) {
    if (legs.length <= 1) {
        return legs;
    }

    // Group by unique leg signature (same orderType, type, strike, expiration, executionDate)
    const groups = new Map<string, ImportLeg[]>();
    legs.forEach((leg) => {
        const key = [
            leg.orderType,
            leg.type,
            leg.strike,
            leg.expirationDate,
            leg.executionDate
        ].join('|');

        if (!groups.has(key)) {
            groups.set(key, []);
        }
        groups.get(key)!.push(leg);
    });

    // Consolidate each group
    const result: ImportLeg[] = [];
    groups.forEach((groupLegs) => {
        if (groupLegs.length === 1) {
            result.push(groupLegs[0]);
            return;
        }

        // Aggregate quantities, premiums, and fees
        let totalQty = 0;
        let weightedPremiumSum = 0;
        let totalFees = 0;
        const externalIds: string[] = [];

        groupLegs.forEach((leg) => {
            totalQty += leg.quantity;
            weightedPremiumSum += leg.premium * leg.quantity;
            totalFees += leg.fees;

            if (leg.externalId) {
                externalIds.push(leg.externalId);
            }
        });

        // Create consolidated leg (use first leg as template)
        const consolidated = { ...groupLegs[0] };
        consolidated.quantity = totalQty;
        consolidated.premium = weightedPremiumSum / totalQty;
        consolidated.fees = totalFees;

        // Generate a new ID that references all originals
        if (externalIds.length > 1) {
            consolidated.id = `CONS-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
            consolidated.consolidatedFrom = externalIds;
        }

        // Preserve assignment flag if any source leg is an assignment
        if (!consolidated.isAssignment && groupLegs.some((leg) => leg.isAssignment)) {
            consolidated.isAssignment = true;
        }

        result.push(consolidated);
    });

    return result;
}

export function parseOptionContractSymbol(this: PositionKeysContext, symbol = '') {
    const compact = (symbol || '').toString().replace(/\s+/g, '').toUpperCase();
    const match = compact.match(/^([A-Z]{1,6})(\d{6})([CP])(\d{8})/);
    if (!match) {
        return null;
    }

    const underlying = match[1];
    const dateDigits = match[2];
    const typeChar = match[3];
    const strikeDigits = match[4];

    const expirationDate = this.parseOfxDate(dateDigits);
    const strike = Number(parseInt(strikeDigits, 10) / 1000);

    return {
        underlying,
        expiration: expirationDate ? expirationDate.toISOString().slice(0, 10) : '',
        type: typeChar === 'P' ? 'PUT' : 'CALL',
        strike,
        multiplier: 100
    };
}

export function sanitizeExternalLegId(value: unknown) {
    if (!value) {
        return '';
    }
    return value.toString().replace(/[^A-Za-z0-9]/g, '');
}

export function groupTransactionsForImport(transactions: ImportTransaction[] = []) {
    const groups = new Map<string, ImportGroup>();
    transactions.forEach((tx) => {
        const group = groups.get(tx.groupKey) ?? { key: tx.groupKey, ticker: tx.underlying, transactions: [] };
        group.transactions.push(tx);
        groups.set(tx.groupKey, group);
    });
    return groups;
}

export function sanitizeImportedLeg(leg: ImportLeg): ImportLeg {
    const clone = { ...leg };
    delete clone.tickerSymbol;
    return clone;
}

/** A position opened by the file being imported. */
export type OpenedPosition = PositionMatchEntry<ImportedTrade> & { openedOn: string }

/** The part of a fill that belongs to one position. Its fee is shared out by quantity. */
export function takeFromLeg(leg: ImportLeg, quantity: number): ImportLeg {
    return { ...leg, quantity, fees: leg.fees * quantity / leg.quantity };
}

/** Whether the position was opened after this close, so the close cannot belong to it. */
export function isOpenedAfter(openedOn: string, close: ImportLeg): boolean {
    return Boolean(close.executionDate) && openedOn > close.executionDate;
}

export function buildPositionIndex(this: PositionKeysContext, trades: EnrichedTrade[] = []) {
    const index = new Map<string, PositionMatchEntry[]>();

    trades.forEach((trade) => {
        const open = new Map<string, number>();
        trade.legs.forEach((leg) => {
            const key = this.buildPositionKey(trade.ticker, leg);
            const direction = { OPEN: 1, CLOSE: -1 }[this.getLegSide(leg)] ?? 0;
            if (key) open.set(key, (open.get(key) || 0) + direction * Math.abs(leg.quantity));
        });
        open.forEach((remaining, key) => {
            if (remaining > 0) index.set(key, [...(index.get(key) || []), { trade, remaining }]);
        });
    });

    return index;
}

export function consumePositionMatches(index: Map<string, PositionMatchEntry[]>, key: string, leg: PositionLeg | null): PositionMatchResult {
    const result: PositionMatchResult = { matched: [], unmatched: Math.abs(Number(leg?.quantity) || 0) };

    (index.get(key) || []).forEach((entry) => {
        const quantity = Math.min(entry.remaining, result.unmatched);
        if (quantity <= 0) {
            return;
        }
        result.matched.push({ trade: entry.trade, quantity });
        entry.remaining -= quantity;
        result.unmatched -= quantity;
    });

    return result;
}

export function buildExistingExternalIdSet(this: PositionKeysContext) {
    return new Set(this.trades.flatMap((trade) => trade.legs.flatMap((leg) => leg.externalId ?? [])));
}

export function inferStrategyFromLegs(this: PositionKeysContext, legs: ImportLeg[] = []) {
    if (!legs.length) {
        return 'Imported Trade';
    }

    // Check if any leg is a stock assignment (from put assignment)
    const hasAssignment = legs.some((leg) => leg.isAssignment === true);

    const openLegs = legs.filter((leg) => this.getLegSide(leg) === 'OPEN');
    // Exclude CASH settlement legs from strategy inference — they record the
    // settlement payment, not an independent position type.
    const filterForStrategy = (legList: ImportLeg[]) => legList.filter((leg) => this.normalizeLegType(leg?.type) !== 'CASH');
    const relevant = filterForStrategy(openLegs.length ? openLegs : legs);

    // Check for Wheel: stock leg (usually from assignment) + option legs (covered calls)
    const stockLegs = relevant.filter((leg) => leg.type === 'STOCK');
    const callLegs = relevant.filter((leg) => leg.type === 'CALL');
    
    // Wheel: stock + covered calls (STO CALL), or stock from assignment
    if (stockLegs.length > 0) {
        const hasShortCalls = callLegs.some((leg) => this.getLegAction(leg) === 'SELL');
        if (hasAssignment || hasShortCalls) {
            return 'Wheel';
        }
    }

    // Several fills of one contract are one position, whatever day they were made.
    const contracts = [...new Map(relevant.map((leg) =>
        [[this.getLegAction(leg), leg.type, leg.strike ?? '', leg.expirationDate || ''].join('|'), leg])).values()];

    if (contracts.length === 1) {
        const leg = contracts[0];
        if (leg.type === 'PUT') {
            return this.getLegAction(leg) === 'SELL' ? 'Cash-Secured Put' : 'Long Put';
        }
        if (leg.type === 'CALL') {
            return this.getLegAction(leg) === 'SELL' ? 'Short Call' : 'Long Call';
        }
        if (leg.type === 'STOCK') {
            return this.getLegAction(leg) === 'SELL' ? 'Stock Sale' : 'Stock Purchase';
        }
    }

    const [first, second] = contracts;
    if (contracts.length === 2 && first.type === second.type && (first.type === 'PUT' || first.type === 'CALL')
        && this.getLegAction(first) !== this.getLegAction(second)) {
        const [shortLeg, longLeg] = this.getLegAction(first) === 'SELL' ? [first, second] : [second, first];
        const shortStrike = Number(shortLeg.strike) || 0;
        const longStrike = Number(longLeg.strike) || 0;
        const kind = first.type === 'PUT' ? 'Put' : 'Call';
        if (shortLeg.expirationDate !== longLeg.expirationDate) {
            return `${shortStrike === longStrike ? 'Calendar' : 'Diagonal'} ${kind} Spread`;
        }
        if (kind === 'Put') {
            return shortStrike > longStrike ? 'Bull Put Spread' : 'Bear Put Spread';
        }
        return shortStrike < longStrike ? 'Bear Call Spread' : 'Bull Call Spread';
    }

    return 'Imported Multi-Leg';
}

export function composeImportNotes(context: ImportContext = {}, options: { legCount?: number; hasClosings?: boolean; note?: string } = {}) {
const fileName = context.fileName || 'OFX file';
const timestamp = new Date();
const dateLabel = timestamp.toLocaleDateString('en-US', { dateStyle: 'medium' });
const timeLabel = timestamp.toLocaleTimeString('en-US', { timeStyle: 'short' });
const parts: string[] = [`Imported from ${fileName} on ${dateLabel} at ${timeLabel}.`];

    if (options.legCount) {
        parts.push(`${options.legCount} leg${options.legCount === 1 ? '' : 's'} detected.`);
    }

    if (options.hasClosings) {
        parts.push('Includes adjustments to existing positions.');
    }

    if (options.note) {
        parts.push(options.note);
    }

    return parts.join(' ');
}
