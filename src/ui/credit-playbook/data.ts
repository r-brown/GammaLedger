// src/ui/credit-playbook/data.ts — Wave 9: Credit playbook data extraction.
// Uses the .call(this, …) delegation pattern.

import type { NormalizedLeg } from '@types-gl/leg'
import { calendarDaysHeld, calendarDaysUntil } from '@utils/dates'
import { dividendTotalOf } from '@trades/dividends'
import type { CreditPlaybookEntry, LegPair } from '@types-gl/credit-playbook'

type TradeRecord = Record<string, unknown>

interface CreditPlaybookDataContext {
  currentDate: Date | unknown
  schwab?: {
    tradeQuoteCache: Map<string, { unrealizedPL: number | null }>
  }
  getSchwabTradeQuoteKey(trade: TradeRecord): string
  creditPlaybookSort?: { key: string; direction: string }
  isClosedStatus(status: unknown): boolean
  isAssignedStatus(status: unknown): boolean
  isWheelPut(trade: Record<string, unknown>): boolean
  isWheelTrade(trade: Record<string, unknown>): boolean
  isCoveredCall(trade: Record<string, unknown>): boolean
  isPmccTrade(trade: Record<string, unknown>): boolean
  hasAssignedInventory(trade: Record<string, unknown>): boolean
  getTradeOpenStockShares(trade: Record<string, unknown>): number
  getNetOpenShortCalls(legs: unknown[]): {
    contracts: number
    details: Array<{ strike: unknown; expiration: string; contracts: number }>
  }
  summarizeLegRealization(trade: Record<string, unknown> | null | undefined): {
    realizedCashFlow: number
    hasRealizedOptions: boolean
    hasOpenGroups: boolean
    openGroupKeys: Set<string>
  }
  /** Infinity when the loss has no limit. */
  getPeakCapitalAtRisk(trade: TradeRecord): number
  summarizeLegs(legs: unknown[]): { activeOpenLegs: NormalizedLeg[] }
  buildLegLifecycleKey(leg: Record<string, unknown>): string
  getLegAction(leg: Record<string, unknown>): string
  extractSpreadPair(trade: TradeRecord, legs: unknown[], now: Date, pairs: LegPair[]): void
  extractIndividualLegPairs(trade: TradeRecord, legs: unknown[], now: Date, pairs: LegPair[]): void
  applyCreditPlaybookSortIndicators(): void
  updateCreditPlaybookView(): void
}

function getFiniteNumber(value: unknown): number | null {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
}

function getPairSortTimestamp(pair: LegPair): number {
    const dateCandidate = pair.exitDate || pair.expirationDate || pair.entryDate;
    if (dateCandidate instanceof Date && !Number.isNaN(dateCandidate.getTime())) {
        return dateCandidate.getTime();
    }

    if (typeof dateCandidate === 'string' && dateCandidate) {
        const parsed = Date.parse(dateCandidate);
        if (Number.isFinite(parsed)) {
            return parsed;
        }
    }

    return Number.NEGATIVE_INFINITY;
}

/** `optionCash` is the option profit of a trade with nothing open, null while something is. */
function reconcileClosedTradePL(trade: TradeRecord, pairs: LegPair[], hasHeldStock: boolean, optionCash: number | null): void {
    if (!pairs.length) {
        return;
    }

    pairs.forEach((pair) => {
        const optionPL = getFiniteNumber(pair.premium) ?? 0;
        pair.optionPL = optionPL;
        pair.stockPL = 0;
        pair.realizedStockPL = 0;
        pair.unrealizedStockPL = 0;
        pair.allInPL = getFiniteNumber(pair.pl) ?? optionPL;
    });

    const tradePL = getFiniteNumber(trade.pl);
    if (tradePL === null) {
        return;
    }

    const legs = Array.isArray(trade.legs) ? trade.legs as TradeRecord[] : [];
    const hasRealizedStockLegs = legs.some((leg) => {
        const type = ((leg?.type as string) || '').toString().trim().toUpperCase();
        return type === 'STOCK' || type === 'CASH';
    });
    const exitReason = ((trade.exitReason as string) || '').toString().trim().toLowerCase();
    const isAssignmentCycle = exitReason.includes('assign') || exitReason.includes('cash settlement');

    if (!hasRealizedStockLegs && !isAssignmentCycle) {
        return;
    }

    const premium = pairs.reduce((sum, pair) => sum + (getFiniteNumber(pair.premium) ?? 0), 0);
    // An option settled in cash: that money is option profit, not stock profit.
    const settlement = optionCash === null ? 0 : Number((optionCash - premium).toFixed(2));
    const stockAdjustment = Number((tradePL - dividendTotalOf(trade) - premium - settlement).toFixed(2));
    if (settlement === 0 && Math.abs(stockAdjustment) < 0.005) {
        return;
    }

    let targetIndex = 0;
    let bestTimestamp = Number.NEGATIVE_INFINITY;
    pairs.forEach((pair, index) => {
        const timestamp = getPairSortTimestamp(pair);
        if (timestamp >= bestTimestamp) {
            bestTimestamp = timestamp;
            targetIndex = index;
        }
    });

    const targetPair = pairs[targetIndex];
    const nextPL = (getFiniteNumber(targetPair.pl) ?? getFiniteNumber(targetPair.premium) ?? 0) + settlement + stockAdjustment;
    targetPair.optionPL = (targetPair.optionPL ?? 0) + settlement;
    targetPair.stockPL = stockAdjustment;
    if (hasHeldStock) {
        targetPair.unrealizedStockPL = stockAdjustment;
    } else {
        targetPair.realizedStockPL = stockAdjustment;
    }
    targetPair.allInPL = Number(nextPL.toFixed(2));
    targetPair.pl = Number(nextPL.toFixed(2));
}

function getPairDate(value: unknown): Date | null {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
    if (typeof value !== 'string' || !value) return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function buildCreditStrategyAggregate(
    context: CreditPlaybookDataContext,
    trade: TradeRecord,
    childPairs: LegPair[],
    now: Date,
    aggregateKind: 'wheel' | 'covered-call' | 'cash-secured-put'
): LegPair {
    const legs = Array.isArray(trade.legs) ? trade.legs : [];
    const heldShares = context.getTradeOpenStockShares(trade);
    const isAssigned = context.hasAssignedInventory(trade);
    const realization = context.summarizeLegRealization(trade);
    const activeOpenLegs = context.summarizeLegs(legs).activeOpenLegs
        .filter((leg) => realization.openGroupKeys.has(
            context.buildLegLifecycleKey(leg as unknown as Record<string, unknown>)
        ));
    const shortCalls = context.getNetOpenShortCalls(legs);
    const usesCurrentCall = aggregateKind === 'covered-call' || (aggregateKind === 'wheel' && isAssigned);
    const currentOptionType = usesCurrentCall ? 'CALL' : 'PUT';
    const currentShortLegs = activeOpenLegs.filter((leg) => {
        return leg.type === currentOptionType
            && context.getLegAction(leg as unknown as Record<string, unknown>) === 'SELL';
    });
    const currentShortQuantity = currentShortLegs.reduce(
        (sum, leg) => sum + Math.abs(Number(leg.quantity) || 0),
        0
    );
    const currentEntryPrice = currentShortQuantity > 0
        ? currentShortLegs.reduce(
            (sum, leg) => sum + (Number(leg.premium) || 0) * Math.abs(Number(leg.quantity) || 0),
            0
        ) / currentShortQuantity
        : null;
    const currentCall = usesCurrentCall
        ? shortCalls.details
            .slice()
            .sort((a, b) => (getPairDate(a.expiration)?.getTime() ?? Number.MAX_SAFE_INTEGER)
                - (getPairDate(b.expiration)?.getTime() ?? Number.MAX_SAFE_INTEGER))[0]
        : undefined;
    const normalizedChildPairs = childPairs.map((pair) => {
        if (!usesCurrentCall) {
            return {
                ...pair,
                isOpen: isAssigned ? false : pair.isOpen,
                isAssigned: false,
                wasAssigned: isAssigned && pair.type === 'PUT'
            };
        }
        const isCurrentCall = pair.isOpen && pair.type === 'CALL' && shortCalls.details.some((detail) => {
            return String(pair.strike ?? '').split('/').includes(String(detail.strike ?? ''))
                && String(detail.expiration ?? '') === String(pair.expirationDate ?? '');
        });
        return {
            ...pair,
            isOpen: Boolean(isCurrentCall),
            isAssigned: false,
            wasAssigned: aggregateKind === 'wheel' && pair.type === 'PUT' && !isCurrentCall
        };
    });
    const openPairs = normalizedChildPairs.filter((pair) => pair.isOpen);
    const isActive = openPairs.length > 0 || heldShares > 0;
    const currentPair = openPairs
        .slice()
        .sort((a, b) => (getPairDate(a.expirationDate)?.getTime() ?? Number.MAX_SAFE_INTEGER)
            - (getPairDate(b.expirationDate)?.getTime() ?? Number.MAX_SAFE_INTEGER))[0];
    const currentCallStrike = typeof currentCall?.strike === 'number' || typeof currentCall?.strike === 'string'
        ? currentCall.strike
        : null;
    const currentExpiration = currentCall?.expiration || currentPair?.expirationDate || null;
    const currentExpirationDate = getPairDate(currentExpiration);
    const dte = currentExpirationDate
        ? Math.max(0, calendarDaysUntil(currentExpirationDate, now) ?? 0)
        : null;

    const entryDates = normalizedChildPairs
        .map((pair) => getPairDate(pair.entryDate))
        .filter((date): date is Date => date !== null)
        .sort((a, b) => a.getTime() - b.getTime());
    const exitDates = normalizedChildPairs
        .map((pair) => getPairDate(pair.exitDate))
        .filter((date): date is Date => date !== null)
        .sort((a, b) => b.getTime() - a.getTime());
    const entryDate = entryDates[0] ?? null;
    const exitDate = isActive ? null : (exitDates[0] ?? null);
    const daysHeld = entryDate
        ? calendarDaysHeld(entryDate, exitDate, now)
        : null;

    const premium = normalizedChildPairs.reduce((sum, pair) => sum + (getFiniteNumber(pair.premium) ?? 0), 0);
    const realizedOptionPL = getFiniteNumber(realization.realizedCashFlow) ?? 0;
    const realizedStockPL = normalizedChildPairs.reduce((sum, pair) => sum + (getFiniteNumber(pair.realizedStockPL) ?? 0), 0);
    const unrealizedStockPL = normalizedChildPairs.reduce((sum, pair) => sum + (getFiniteNumber(pair.unrealizedStockPL) ?? 0), 0);
    const stockPL = realizedStockPL + unrealizedStockPL;
    const dividendPL = dividendTotalOf(trade);
    const allInPL = realizedOptionPL + stockPL + dividendPL;

    return {
        tradeId: trade.id as string,
        ticker: trade.ticker as string,
        strategy: trade.strategy as string,
        type: currentCall ? 'CALL' : (currentPair?.type || (heldShares > 0
            ? 'STOCK'
            : aggregateKind === 'wheel' ? 'WHEEL' : aggregateKind === 'cash-secured-put' ? 'PUT' : 'CALL')),
        strike: currentCallStrike ?? currentPair?.strike ?? '—',
        quantity: currentCall?.contracts ?? currentPair?.quantity ?? 0,
        pricePerContract: currentEntryPrice ?? currentPair?.pricePerContract,
        fees: normalizedChildPairs.reduce((sum, pair) => sum + (getFiniteNumber(pair.fees) ?? 0), 0),
        premium,
        optionPL: realizedOptionPL,
        realizedOptionPL,
        hasRealizedOptionActivity: realization.hasRealizedOptions
            || (normalizedChildPairs.length > 0 && !realization.hasOpenGroups),
        stockPL,
        realizedStockPL,
        unrealizedStockPL,
        dividendPL,
        allInPL,
        pl: allInPL,
        entryDate,
        expirationDate: currentExpiration,
        exitDate,
        daysHeld,
        dte,
        isOpen: isActive,
        isAssigned,
        isRolling: openPairs.some((pair) => pair.isRolling),
        isCreditAggregate: true,
        aggregateKind,
        heldShares,
        openCallContracts: shortCalls.contracts,
        childPairs: normalizedChildPairs,
        trade
    };
}

export function extractCreditPlaybookLegPairs(
    this: CreditPlaybookDataContext,
    entries: CreditPlaybookEntry[] = []
): LegPair[] {
    const pairs: LegPair[] = [];
    const now = this.currentDate instanceof Date ? this.currentDate : new Date();

    entries.forEach((entry) => {
        const trade = entry.trade;
        const legs = (trade?.legs as unknown[]) || [];
        if (!legs.length) {
            return;
        }

        const tradePairs: LegPair[] = [];

        const strategy = (trade.strategy as string) || '';
        const strategyLower = strategy.toLowerCase();
        const isMultiLeg = strategyLower.includes('spread')
            || strategyLower.includes('condor')
            || strategyLower.includes('butterfly')
            || strategyLower.includes('iron')
            || strategyLower.includes('straddle')
            || strategyLower.includes('strangle')
            || strategyLower.includes('collar')
            || strategyLower.includes('albatross')
            || strategyLower.includes('diagonal')
            || strategyLower.includes('jade lizard')
            || strategyLower.includes('reverse jade')
            || strategyLower.includes('broken wing')
            || strategyLower.includes('box')
            || strategyLower.includes('guts')
            || strategyLower.includes('synthetic');

        if (isMultiLeg) {
            this.extractSpreadPair(trade, legs, now, tradePairs);
        } else {
            this.extractIndividualLegPairs(trade, legs, now, tradePairs);
        }

        const realization = this.summarizeLegRealization(trade);
        const hasHeldStock = this.getTradeOpenStockShares(trade) > 0;
        reconcileClosedTradePL(trade, tradePairs, hasHeldStock,
            hasHeldStock || realization.hasOpenGroups ? null : realization.realizedCashFlow);
        let addedPairs: LegPair[];
        if (this.isWheelTrade(trade)) {
            addedPairs = [buildCreditStrategyAggregate(this, trade, tradePairs, now, 'wheel')];
        } else if (this.isCoveredCall(trade) && !this.isPmccTrade(trade)) {
            addedPairs = [buildCreditStrategyAggregate(this, trade, tradePairs, now, 'covered-call')];
        } else if (this.isWheelPut(trade)) {
            addedPairs = [buildCreditStrategyAggregate(this, trade, tradePairs, now, 'cash-secured-put')];
        } else {
            addedPairs = tradePairs;
        }

        if (!addedPairs.some(pair => pair.isCreditAggregate) && addedPairs.length > 0) {
            // Non-aggregate rows historically treated every opening credit or
            // debit as option P&L. Reclassify that amount: terminated groups
            // are realized; the still-open group is valued by Schwab below.
            const realizedOptionPL = getFiniteNumber(realization.realizedCashFlow) ?? 0;
            for (const pair of addedPairs) {
                pair.realizedOptionPL = 0;
                pair.optionPL = 0;
                pair.hasRealizedOptionActivity = false;
                pair.allInPL = getFiniteNumber(pair.stockPL) ?? 0;
                pair.pl = pair.allInPL;
            }
            const realizedPair = addedPairs.find(pair => pair.isOpen) || addedPairs[addedPairs.length - 1];
            realizedPair.realizedOptionPL = realizedOptionPL;
            realizedPair.optionPL = realizedOptionPL;
            realizedPair.hasRealizedOptionActivity = realization.hasRealizedOptions;
            realizedPair.allInPL = (getFiniteNumber(realizedPair.allInPL) ?? 0) + realizedOptionPL + dividendTotalOf(trade);
            realizedPair.dividendPL = dividendTotalOf(trade);
            realizedPair.pl = realizedPair.allInPL;
        }

        const currentOptionPL = this.schwab?.tradeQuoteCache.get(this.getSchwabTradeQuoteKey(trade))?.unrealizedPL;
        if (Number.isFinite(currentOptionPL) && addedPairs.length > 0) {
            // A Schwab trade quote values every active option leg together, so
            // attach it to exactly one displayed parent/strategy row.
            const markedPair = addedPairs.find(pair => pair.isOpen) || addedPairs[0];
            markedPair.unrealizedOptionPL = Number(currentOptionPL);
            markedPair.allInPL = (Number(markedPair.allInPL ?? markedPair.pl) || 0) + Number(currentOptionPL);
            markedPair.pl = markedPair.allInPL;
        } else if (realization.hasOpenGroups) {
            // Without a price nobody knows what the open options are worth: no result, not $0.
            for (const pair of addedPairs.filter(pair => pair.isOpen)) {
                pair.allInPL = null;
                pair.pl = null;
                pair.isUnpriced = true;
            }
        }
        // The trade's own risk, so that a row's return is its share of the trade's return.
        const capital = this.getPeakCapitalAtRisk(trade);
        for (const pair of addedPairs) {
            pair.capital = realization.hasOpenGroups ? entry.capitalAtRisk : 0;
            pair.roi = Number.isFinite(capital) && capital > 0 && typeof pair.allInPL === 'number'
                ? (pair.allInPL / capital) * 100
                : null;
        }
        pairs.push(...addedPairs);
    });

    return pairs;
}

export function sortCreditPlaybook(this: CreditPlaybookDataContext, sortKey: string): void {
    if (!sortKey) {
        return;
    }

    const currentKey = this.creditPlaybookSort?.key;
    const currentDirection = this.creditPlaybookSort?.direction || 'desc';
    const isSameKey = currentKey === sortKey;
    const nextDirection = isSameKey && currentDirection === 'asc' ? 'desc' : 'asc';

    this.creditPlaybookSort = {
        key: sortKey,
        direction: isSameKey ? nextDirection : (sortKey === 'openedDate' ? 'desc' : 'asc')
    };

    this.applyCreditPlaybookSortIndicators();
    this.updateCreditPlaybookView();
}
