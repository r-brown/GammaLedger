// Turns a saved trade into the one the app shows, with every calculated field.

import type { OpenLot } from '@calculations/lots'
import type { NormalizedLeg } from '@types-gl/leg'
import type { LegSummary } from '@types-gl/leg-summary'
import type { LegLifecycleResult } from '@types-gl/lifecycle'
import { toRiskValue } from './risk'
import { priceAssignmentShares } from './assignment'
import { calculateBasisROI } from '@calculations/pnl'
import { isPastExpiryCutoff } from '@utils/dates'
import type { EnrichedTrade } from '@types-gl/trade'

interface EnrichContext {
    getLegAction(leg: Record<string, unknown>): string
    getLegSide(leg: Record<string, unknown>): string
    getLegMultiplier(leg: Record<string, unknown>): number
    normalizeLeg(leg: Record<string, unknown>, index?: number): NormalizedLeg
    summarizeLegs(legs: unknown[]): LegSummary
    buildLegLifecycleKey(leg: Record<string, unknown>): string
    determineTradeLifecycleStatus(trade: Record<string, unknown>, summary: LegSummary): LegLifecycleResult
    deriveTradeTypeFromLeg(leg: Record<string, unknown> | null): string
    deriveTradeDirectionFromLeg(leg: Record<string, unknown> | null): string
    hasNonExpiredOpenShortOptions(trade: Record<string, unknown>): boolean
    // External helpers
    normalizeUnderlyingType(type: unknown, opts?: { fallback?: string }): string
    parseDateValue(value: unknown): Date | null
    normalizeStatus(status: unknown): string
    normalizeTradeStatusInput(input: unknown): string
    isClosedStatus(status: unknown): boolean
    isWheelOrPmccTrade(trade: Record<string, unknown>): boolean
    isPmccTrade(trade: Record<string, unknown>): boolean
    getTradeWheelCoverage(trade: Record<string, unknown>): string
    getTradeOpenStockShares(trade: Record<string, unknown>): number
    getTradeShortShares(trade: Record<string, unknown>): number
    getPeakCapitalAtRisk(trade: Record<string, unknown>): number
    getNetOpenLongCallContracts(trade: Record<string, unknown>): number
    computeWheelEffectiveCostBasis(trade: Record<string, unknown>): { shares: number; heldShares: number; longCallCost: number; assignmentCostBasis: number; effectiveCostBasis: number }
    summarizeLegRealization(trade: Record<string, unknown> | null | undefined): { realizedStock: number; hasOpenGroups: boolean; openLots: OpenLot[] }
    assessRisk(trade: Record<string, unknown>, summary: LegSummary): { maxRiskValue: number; maxRiskLabel: string; unlimited: boolean }
    getStrategyDisplayName(name: string): string
    derivePrimaryStrike(summary: LegSummary): number | null
    buildStrikeDisplay(trade: Record<string, unknown>, summary?: LegSummary | null): string
    getActiveStrikeForDisplay(summary: LegSummary): number | null
    formatCurrency(value: number): string
    calculatePL(trade: Record<string, unknown> | null | undefined): number
    calculateROI(trade: Record<string, unknown>): number
    calculateMaxRisk(trade: Record<string, unknown> | null | undefined): number
    calculateDaysHeld(trade: Record<string, unknown> | null | undefined): number
    calculateDTE(expirationDate: string | null | undefined, trade: Record<string, unknown>): number | null
    calculateWeeklyROI(trade: Record<string, unknown> | null | undefined): number
    calculateMonthlyROI(trade: Record<string, unknown> | null | undefined): number
    calculateAnnualizedROI(trade: Record<string, unknown> | null | undefined): number
    // Optional external helpers
    getCachedQuote?: (ticker: string) => { value?: { price?: number } } | null
    schwab?: { quoteCache?: Map<string, { price?: number }> }
    // Properties
    currentDate: Date
    _wheelPriceFallbackWarned?: boolean
}

export function enrichTradeData(
    this: EnrichContext,
    trade: Record<string, unknown>
): EnrichedTrade {
    const enriched: Record<string, unknown> = { ...trade };
    delete enriched.optionType;

    const rawStrategy = ((enriched.strategy as string) || '').toString().trim();
    enriched.strategy = this.getStrategyDisplayName(rawStrategy);

    enriched.underlyingType = this.normalizeUnderlyingType(trade.underlyingType, { fallback: 'Stock' });

    // Assignment shares saved without a price are bought at the assigned put's
    // strike; shares nothing explains stay unpriced and are reported, not guessed.
    const rawLegs = Array.isArray(enriched.legs) ? enriched.legs as Record<string, unknown>[] : [];
    const normalizedLegs = rawLegs.map((leg, index) => this.normalizeLeg(leg, index));
    const assignmentPricing = priceAssignmentShares(
        normalizedLegs, leg => this.buildLegLifecycleKey(leg as unknown as Record<string, unknown>));
    enriched.unpricedShareLegs = assignmentPricing.unpriced;
    enriched.assumedShareLegs = assignmentPricing.assumed;
    // Only the price fields are carried over, so the other raw fields survive.
    const pricedLegs = rawLegs.map((raw, index) => {
        const leg = assignmentPricing.legs[index];
        if (leg === normalizedLegs[index]) return raw;
        const { strike, premium, priceInferred, priceAssumed } = leg;
        return { ...raw, strike, premium, priceInferred, priceAssumed };
    });
    const legSummary = this.summarizeLegs(pricedLegs);

    // A saved 'Expired' that the legs contradict (a contract is still live) is
    // dropped with its close date and reason, so everything is derived afresh.
    const now = this.currentDate;
    if (this.normalizeStatus(enriched.status) === 'expired'
        && !this.normalizeTradeStatusInput(trade.statusOverride)
        && legSummary.activeOpenLegs.some(leg => leg.expirationDate && !isPastExpiryCutoff(leg.expirationDate, now))) {
        delete enriched.status;
        delete enriched.closedDate;
        delete enriched.exitDate;
        if (enriched.exitReason === 'Expired OTM') delete enriched.exitReason;
    }

    enriched.legs = legSummary.legs;
    enriched.legsCount = legSummary.legsCount;
    enriched.openContracts = Math.max(0, legSummary.openContracts - legSummary.closeContracts);
    enriched.closeContracts = legSummary.closeContracts;
    enriched.openLegs = Math.max(0, legSummary.openLegs - legSummary.closeLegs);
    enriched.rollLegs = legSummary.rollLegs;
    enriched.totalFees = Number(legSummary.totalFees.toFixed(4));
    enriched.totalDebit = Number(legSummary.totalDebit.toFixed(2));
    enriched.totalCredit = Number(legSummary.totalCredit.toFixed(2));
    enriched.cashFlow = Number(legSummary.cashFlow.toFixed(2));
    const initialCapitalAtRisk = Number(legSummary.capitalAtRisk);
    enriched.capitalAtRisk = Number.isFinite(initialCapitalAtRisk)
        ? Number(initialCapitalAtRisk.toFixed(2))
        : initialCapitalAtRisk;
    enriched.fees = enriched.totalFees;
    enriched.primaryLeg = legSummary.primaryLeg;

    const userRiskOverride = Number(trade.maxRiskOverride);
    if (Number.isFinite(userRiskOverride) && userRiskOverride > 0) {
        enriched.maxRiskOverride = userRiskOverride;
    } else {
        enriched.maxRiskOverride = null;
    }

    const primaryLeg = legSummary.primaryLeg;
    enriched.tradeType = this.deriveTradeTypeFromLeg(primaryLeg as unknown as Record<string, unknown>);
    enriched.tradeDirection = this.deriveTradeDirectionFromLeg(primaryLeg as unknown as Record<string, unknown>);

    // For trades with stock assignments, use total stock shares as quantity
    const openLegsForStock = legSummary.legs.filter(leg => this.getLegSide(leg as unknown as Record<string, unknown>) === 'OPEN');
    const stockLegs = openLegsForStock.filter(leg => leg.type === 'STOCK');

    if (stockLegs.length > 0) {
        const totalShares = stockLegs.reduce((sum, leg) => {
            const quantity = leg.quantity * this.getLegMultiplier(leg as unknown as Record<string, unknown>);
            return sum + (this.getLegAction(leg as unknown as Record<string, unknown>) === 'BUY' ? quantity : -quantity);
        }, 0);
        const absShares = Math.abs(Math.round(totalShares));
        if (absShares > 0) {
            enriched.quantity = absShares;
        } else {
            const normalizedQuantity = primaryLeg ? Math.abs(Number(primaryLeg.quantity) || 0) : 0;
            enriched.quantity = enriched.tradeDirection === 'short' ? -normalizedQuantity : normalizedQuantity;
        }
    } else {
        const primaryType = ((primaryLeg?.type as string) || '').toUpperCase();
        const primaryStrike = Number(primaryLeg?.strike) || 0;
        const primaryExpiration = (primaryLeg?.expirationDate as string) || '';

        const matchingOpenLegs = openLegsForStock.filter(leg => {
            const type = (leg.type || '').toUpperCase();
            const strike = Number(leg.strike) || 0;
            const expiration = (leg.expirationDate as string) || '';
            return type === primaryType && strike === primaryStrike && expiration === primaryExpiration;
        });

        let totalQuantity = 0;
        if (matchingOpenLegs.length > 0) {
            totalQuantity = matchingOpenLegs.reduce((sum, leg) => sum + Math.abs(Number(leg.quantity) || 0), 0);
        } else {
            totalQuantity = primaryLeg ? Math.abs(Number(primaryLeg.quantity) || 0) : 0;
        }

        enriched.quantity = enriched.tradeDirection === 'short' ? -totalQuantity : totalQuantity;
    }

    enriched.strikePrice = this.derivePrimaryStrike(legSummary);
    enriched.multiplier = this.getLegMultiplier(primaryLeg as unknown as Record<string, unknown>);
    enriched.displayStrike = this.buildStrikeDisplay(enriched, legSummary);

    const activeStrike = this.getActiveStrikeForDisplay(legSummary);
    enriched.activeStrikePrice = Number.isFinite(activeStrike as number) ? Number(activeStrike) : null;

    const entryPrice = legSummary.entryPrice;
    const exitPrice = legSummary.exitPrice;
    enriched.entryPrice = Number.isFinite(entryPrice as number) ? Number((entryPrice as number).toFixed(4)) : null;
    enriched.exitPrice = Number.isFinite(exitPrice as number) ? Number((exitPrice as number).toFixed(4)) : null;

    const riskInfo = this.assessRisk(enriched, legSummary);
    if (enriched.maxRiskOverride) {
        riskInfo.maxRiskValue = enriched.maxRiskOverride as number;
        riskInfo.maxRiskLabel = this.formatCurrency(enriched.maxRiskOverride as number);
        riskInfo.unlimited = false;
        legSummary.capitalAtRisk = enriched.maxRiskOverride as number;
    }

    enriched.capitalAtRisk = riskInfo.maxRiskValue;
    if (Number.isFinite(enriched.capitalAtRisk as number)) {
        enriched.capitalAtRisk = Number((enriched.capitalAtRisk as number).toFixed(2));
    }
    enriched.maxRiskLabel = riskInfo.maxRiskLabel;
    enriched.riskIsUnlimited = riskInfo.unlimited;
    // M3 — typed RiskValue alongside the legacy number sentinel
    enriched.riskValue = toRiskValue(riskInfo.maxRiskValue);

    const legacyEntryDate = (enriched as Record<string, unknown>).entryDate as string;
    const legacyExitDate = (enriched as Record<string, unknown>).exitDate as string;
    const openedDate = this.parseDateValue((enriched.openedDate as string) || legacyEntryDate || legSummary.openedDate);
    const closedDate = this.parseDateValue((enriched.closedDate as string) || legacyExitDate || (legSummary.closeLegs > 0 ? legSummary.closedDate : null));

    let expirationDate = this.parseDateValue(enriched.expirationDate as string);
    if (!expirationDate && legSummary.latestExpiration) {
        expirationDate = legSummary.latestExpiration;
    }

    const pmccShortExpiration = legSummary.nextShortCallExpiration || legSummary.nearestShortCallExpiration || null;
    if (this.isPmccTrade(enriched) && pmccShortExpiration) {
        expirationDate = pmccShortExpiration;
    }

    if (!this.isPmccTrade(enriched) && this.isWheelOrPmccTrade(enriched)) {
        // hasNetOpenOptionLegs would count an assignment-closed put as still
        // open (assignment terminates it via a stock leg, not a BTC leg), which
        // kept a bought-back covered call's expiration/DTE alive (issue #40).
        const hasActiveOptions = this.hasNonExpiredOpenShortOptions({ ...enriched, legs: legSummary.legs });
        if (hasActiveOptions && pmccShortExpiration) {
            expirationDate = pmccShortExpiration;
        } else if (!hasActiveOptions && this.getTradeOpenStockShares(enriched) > 0) {
            expirationDate = null;
        }
    }

    enriched.pmccShortExpiration = pmccShortExpiration ? pmccShortExpiration.toISOString().slice(0, 10) : '';
    enriched.longExpirationDate = legSummary.latestExpiration ? legSummary.latestExpiration.toISOString().slice(0, 10) : '';

    enriched.openedDate = openedDate ? openedDate.toISOString().slice(0, 10) : '';
    enriched.closedDate = closedDate ? closedDate.toISOString().slice(0, 10) : '';
    delete (enriched as Record<string, unknown>).entryDate;
    delete (enriched as Record<string, unknown>).exitDate;
    enriched.expirationDate = expirationDate ? expirationDate.toISOString().slice(0, 10) : '';

    enriched.pl = this.calculatePL(enriched);
    enriched.roi = this.calculateROI(enriched);
    enriched.maxRisk = this.calculateMaxRisk(enriched);

    const lifecycle = this.determineTradeLifecycleStatus(enriched, legSummary);
    enriched.lifecycleMeta = lifecycle.meta;
    enriched.lifecycleStatus = lifecycle.status;

    enriched.wheelCoverage = this.getTradeWheelCoverage(enriched);

    if (enriched.wheelCoverage === 'uncovered') {
        enriched.lifecycleStatus = 'awaiting_coverage';
    }

    // The status decides what is realized, so it is settled before anything is valued.
    const manualStatus = this.normalizeTradeStatusInput(trade.statusOverride);
    if (manualStatus) {
        enriched.statusOverride = manualStatus;
        enriched.status = manualStatus;
    } else {
        if ('statusOverride' in enriched) {
            delete enriched.statusOverride;
        }
        enriched.status = lifecycle.status;
    }

    const heldStockShares = this.getTradeOpenStockShares(enriched);
    const heldLongCallContracts = this.isPmccTrade(enriched)
        ? this.getNetOpenLongCallContracts(enriched)
        : 0;
    const isShort = this.getTradeShortShares(enriched) > 0;
    const hasHeldExposure = !this.isClosedStatus(enriched.status)
        && (heldStockShares > 0 || heldLongCallContracts > 0 || isShort);

    if (hasHeldExposure) {
        const cb = this.computeWheelEffectiveCostBasis(enriched);
        // Shares sold short are no inventory: they have a value to buy back, but no cost basis.
        enriched.shares = isShort ? null : cb.shares;
        enriched.effectiveCostBasis = !isShort && Number.isFinite(cb.effectiveCostBasis)
            ? Number(cb.effectiveCostBasis.toFixed(2))
            : null;

        const ticker = ((trade.ticker as string) || '').toString().trim().toUpperCase();
        const schwabPrice = Number(this.schwab?.quoteCache?.get(ticker)?.price);
        const cachedQuote = this.getCachedQuote ? this.getCachedQuote(ticker) : null;
        const finnhubPrice = Number(cachedQuote?.value?.price);
        const snapshotPrice = Number(trade.marketPriceSnapshot);
        let resolvedPrice = schwabPrice;
        let priceSource = 'schwab-cache';
        if (!Number.isFinite(resolvedPrice) || resolvedPrice <= 0) {
            resolvedPrice = finnhubPrice;
            priceSource = 'live';
        }
        if (!Number.isFinite(resolvedPrice) || resolvedPrice <= 0) {
            resolvedPrice = snapshotPrice;
            priceSource = 'snapshot';
        }
        const shareCost = cb.assignmentCostBasis - cb.longCallCost;
        if ((!Number.isFinite(resolvedPrice) || resolvedPrice <= 0) && shareCost / cb.heldShares > 0) {
            resolvedPrice = shareCost / cb.heldShares;
            priceSource = 'fallback-strike';
            if (!this._wheelPriceFallbackWarned) {
                console.warn('[GammaLedger] No market price for wheel position(s); falling back to entry strike for unrealized P&L. Set Finnhub API key in Settings for live quotes.');
                this._wheelPriceFallbackWarned = true;
            }
        }

        // Shares at the market price, a PMCC's long calls at cost: the share price says nothing
        // about what an option is worth. Portfolio totals use the option quote when there is one.
        const priced = cb.heldShares === 0 || (Number.isFinite(resolvedPrice) && resolvedPrice > 0);
        enriched.longCallCarryingValue = cb.longCallCost > 0 ? Number(cb.longCallCost.toFixed(2)) : null;
        enriched.marketValue = null;
        enriched.marketPriceSource = null;
        enriched.unrealizedPL = null;
        if (priced) {
            const shareValue = cb.heldShares === 0 ? 0 : resolvedPrice * cb.heldShares;
            const unrealizedPL = shareValue + cb.longCallCost - cb.effectiveCostBasis;
            if (cb.heldShares !== 0) {
                enriched.marketValue = Number(shareValue.toFixed(2));
                enriched.marketPriceSource = priceSource;
            }
            enriched.unrealizedPL = Number(unrealizedPL.toFixed(2));
            enriched.pl = Number((unrealizedPL + this.summarizeLegRealization(enriched).realizedStock).toFixed(2));
            enriched.roi = calculateBasisROI(enriched.pl as number, isShort ? this.getPeakCapitalAtRisk(enriched) : cb.effectiveCostBasis);
        }
    } else {
        enriched.shares = null;
        enriched.effectiveCostBasis = null;
        enriched.marketValue = null;
        enriched.unrealizedPL = null;
        enriched.longCallCarryingValue = null;
    }

    if (typeof lifecycle.openContractsOverride === 'number') {
        enriched.openContracts = Math.max(0, lifecycle.openContractsOverride);
    }

    if (lifecycle.effectiveClosedDate) {
        enriched.closedDate = lifecycle.effectiveClosedDate;
        delete (enriched as Record<string, unknown>).exitDate;
    }

    if (lifecycle.exitReason && !enriched.exitReason) {
        enriched.exitReason = lifecycle.exitReason;
    }

    enriched.partialClose = Boolean(lifecycle.meta?.hasCloseActivity && lifecycle.meta?.unmatchedExposure > 0);
    enriched.rolledForward = Boolean(lifecycle.meta?.hasRollLegs);
    enriched.autoExpired = lifecycle.status === 'Expired' && Boolean(lifecycle.meta?.expirationPassed);

    enriched.daysHeld = this.calculateDaysHeld(enriched);
    enriched.dte = this.calculateDTE(enriched.expirationDate as string, enriched);
    enriched.weeklyROI = this.calculateWeeklyROI(enriched);
    enriched.monthlyROI = this.calculateMonthlyROI(enriched);
    enriched.annualizedROI = this.calculateAnnualizedROI(enriched);

    // Built up field by field above, so the compiler cannot see that it is complete.
    return enriched as EnrichedTrade;
}
