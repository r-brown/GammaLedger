// Turns a saved trade into the one the app shows, with every calculated field.

import type { OpenLot } from '@calculations/lots'
import type { NormalizedLeg } from '@types-gl/leg'
import type { LegSummary } from '@types-gl/leg-summary'
import type { LegLifecycleResult } from '@types-gl/lifecycle'
import { toRiskValue } from './risk'
import { priceAssignmentShares } from './assignment'
import { dividendsOf, sumDividends } from './dividends'
import { calculateBasisROI } from '@calculations/pnl'
import { isPastExpiryCutoff } from '@utils/dates'
import type { EnrichedTrade } from '@types-gl/trade'
import type { MarketPriceSource } from '@types-gl/common'

type AnyLeg = NormalizedLeg | Record<string, unknown>
/** The trade while its fields are being worked out one by one. */
type Draft = Record<string, unknown>

/** What these functions use from the app. */
interface EnrichContext {
    getLegAction(leg: AnyLeg): string
    getLegSide(leg: AnyLeg): string
    getLegMultiplier(leg: AnyLeg): number
    normalizeLeg(leg: Record<string, unknown>, index?: number): NormalizedLeg
    summarizeLegs(legs: unknown[]): LegSummary
    buildLegLifecycleKey(leg: AnyLeg): string
    determineTradeLifecycleStatus(trade: Record<string, unknown>, summary: LegSummary): LegLifecycleResult
    deriveTradeTypeFromLeg(leg: AnyLeg | null): string
    deriveTradeDirectionFromLeg(leg: AnyLeg | null): string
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
    computeWheelEffectiveCostBasis(trade: Record<string, unknown>): { shares: number; exactHeldShares: number; longCallCost: number; assignmentCostBasis: number; effectiveCostBasis: number }
    summarizeLegRealization(trade: Record<string, unknown> | null | undefined): { realizedStock: number; hasOpenGroups: boolean; openLots: OpenLot[] }
    assessRisk(trade: Record<string, unknown>, summary: LegSummary): { maxRiskValue: number; maxRiskLabel: string; unlimited: boolean }
    getStrategyDisplayName(name: string): string
    derivePrimaryStrike(summary: LegSummary): number | null
    buildStrikeDisplay(trade: Record<string, unknown>, summary?: LegSummary | null): string
    getActiveStrikeForDisplay(summary: LegSummary): number | null
    formatCurrency(value: number): string
    calculatePL(trade: Record<string, unknown> | null | undefined): number
    calculateROI(trade: Record<string, unknown>): number | null
    calculateMaxRisk(trade: Record<string, unknown> | null | undefined): number
    calculateDaysHeld(trade: Record<string, unknown> | null | undefined): number
    calculateDTE(expirationDate: string | null | undefined, trade: Record<string, unknown>): number | null
    calculateWeeklyROI(trade: Record<string, unknown> | null | undefined): number | null
    calculateMonthlyROI(trade: Record<string, unknown> | null | undefined): number | null
    calculateAnnualizedROI(trade: Record<string, unknown> | null | undefined): number | null
    // Optional external helpers
    getCachedQuote?: (ticker: string) => { value?: { price?: number } } | null
    schwab?: { quoteCache?: Map<string, { price?: number }> }
    // Properties
    currentDate: Date
    _wheelPriceFallbackWarned?: boolean
}

const round = (value: number, digits = 2): number => Number(value.toFixed(digits));
const roundIfFinite = (value: number, digits = 2): number => Number.isFinite(value) ? round(value, digits) : value;
const roundOrNull = (value: number | null, digits: number): number | null =>
    value !== null && Number.isFinite(value) ? round(value, digits) : null;
const toDateText = (date: Date | null): string => date ? date.toISOString().slice(0, 10) : '';
const isPrice = (value: number): boolean => Number.isFinite(value) && value > 0;

/**
 * Assignment shares saved without a price are bought at the assigned put's
 * strike; shares nothing explains stay unpriced and are reported, not guessed.
 */
function priceShareLegs(context: EnrichContext, draft: Draft): Record<string, unknown>[] {
    const rawLegs = Array.isArray(draft.legs) ? draft.legs as Record<string, unknown>[] : [];
    const normalizedLegs = rawLegs.map((leg, index) => context.normalizeLeg(leg, index));
    const pricing = priceAssignmentShares(normalizedLegs, leg => context.buildLegLifecycleKey(leg));
    draft.unpricedShareLegs = pricing.unpriced;
    draft.assumedShareLegs = pricing.assumed;
    // Only the price fields are carried over, so the other raw fields survive.
    return rawLegs.map((raw, index) => {
        const leg = pricing.legs[index];
        if (leg === normalizedLegs[index]) return raw;
        const { strike, premium, priceInferred, priceAssumed } = leg;
        return { ...raw, strike, premium, priceInferred, priceAssumed };
    });
}

/**
 * A saved 'Expired' that the legs contradict (a contract is still live) is
 * dropped with its close date and reason, so everything is derived afresh.
 */
function dropContradictedExpiry(context: EnrichContext, draft: Draft, summary: LegSummary): void {
    const now = context.currentDate;
    if (context.normalizeStatus(draft.status) !== 'expired'
        || context.normalizeTradeStatusInput(draft.statusOverride)
        || !summary.activeOpenLegs.some(leg => leg.expirationDate && !isPastExpiryCutoff(leg.expirationDate, now))) return;
    delete draft.status;
    delete draft.closedDate;
    delete draft.exitDate;
    if (draft.exitReason === 'Expired OTM') delete draft.exitReason;
}

function addLegTotals(context: EnrichContext, draft: Draft, summary: LegSummary): void {
    draft.legs = summary.legs;
    draft.legsCount = summary.legsCount;
    draft.openContracts = Math.max(0, summary.openContracts - summary.closeContracts);
    draft.closeContracts = summary.closeContracts;
    draft.openLegs = Math.max(0, summary.openLegs - summary.closeLegs);
    draft.rollLegs = summary.rollLegs;
    draft.totalFees = round(summary.totalFees, 4);
    draft.fees = draft.totalFees;
    draft.totalDebit = round(summary.totalDebit);
    draft.totalCredit = round(summary.totalCredit);
    draft.cashFlow = round(summary.cashFlow);
    draft.capitalAtRisk = roundIfFinite(Number(summary.capitalAtRisk));
    draft.entryPrice = roundOrNull(summary.entryPrice, 4);
    draft.exitPrice = roundOrNull(summary.exitPrice, 4);

    draft.primaryLeg = summary.primaryLeg;
    draft.tradeType = context.deriveTradeTypeFromLeg(summary.primaryLeg);
    draft.tradeDirection = context.deriveTradeDirectionFromLeg(summary.primaryLeg);
    draft.quantity = positionQuantity(context, summary, draft.tradeDirection === 'short');
}

/** Shares for a trade that holds stock, else the contracts opened like the main leg. Negative when short. */
function positionQuantity(context: EnrichContext, summary: LegSummary, isShort: boolean): number {
    const { primaryLeg } = summary;
    const openLegs = summary.legs.filter(leg => context.getLegSide(leg) === 'OPEN');
    const shareLegs = openLegs.filter(leg => leg.type === 'STOCK');
    const shares = Math.abs(Math.round(shareLegs.reduce((sum, leg) => {
        const quantity = leg.quantity * context.getLegMultiplier(leg);
        return sum + (context.getLegAction(leg) === 'BUY' ? quantity : -quantity);
    }, 0)));
    if (shares > 0) return shares;

    const likePrimary = shareLegs.length > 0 ? [] : openLegs.filter(leg => leg.type === primaryLeg?.type
        && (Number(leg.strike) || 0) === (Number(primaryLeg.strike) || 0)
        && (leg.expirationDate || '') === (primaryLeg.expirationDate || ''));
    const quantity = likePrimary.length > 0
        ? likePrimary.reduce((sum, leg) => sum + Math.abs(leg.quantity), 0)
        : Math.abs(primaryLeg?.quantity ?? 0);
    return isShort ? -quantity : quantity;
}

function addStrikes(context: EnrichContext, draft: Draft, summary: LegSummary): void {
    draft.strikePrice = context.derivePrimaryStrike(summary);
    draft.multiplier = context.getLegMultiplier(summary.primaryLeg ?? {});
    draft.displayStrike = context.buildStrikeDisplay(draft, summary);
    const activeStrike = context.getActiveStrikeForDisplay(summary);
    draft.activeStrikePrice = Number.isFinite(activeStrike) ? activeStrike : null;
}

/** The most the trade can lose. An amount the user entered replaces the calculated one. */
function addRisk(context: EnrichContext, draft: Draft, summary: LegSummary): void {
    const override = Number(draft.maxRiskOverride);
    draft.maxRiskOverride = isPrice(override) ? override : null;

    const risk = context.assessRisk(draft, summary);
    if (draft.maxRiskOverride) {
        risk.maxRiskValue = override;
        risk.maxRiskLabel = context.formatCurrency(override);
        risk.unlimited = false;
        summary.capitalAtRisk = override;
    }
    draft.capitalAtRisk = roundIfFinite(risk.maxRiskValue);
    draft.maxRiskLabel = risk.maxRiskLabel;
    draft.riskIsUnlimited = risk.unlimited;
    // M3 — typed RiskValue alongside the legacy number sentinel
    draft.riskValue = toRiskValue(risk.maxRiskValue);
}

/** The expiration to show: the short call's for a PMCC or covered wheel, none for a wheel that only holds shares. */
function shownExpiration(context: EnrichContext, draft: Draft, summary: LegSummary, shortCallExpiration: Date | null): Date | null {
    const expiration = context.parseDateValue(draft.expirationDate) || summary.latestExpiration;
    if (context.isPmccTrade(draft)) return shortCallExpiration ?? expiration;
    if (!context.isWheelOrPmccTrade(draft)) return expiration;
    // hasNetOpenOptionLegs would count an assignment-closed put as still
    // open (assignment terminates it via a stock leg, not a BTC leg), which
    // kept a bought-back covered call's expiration/DTE alive (issue #40).
    if (context.hasNonExpiredOpenShortOptions({ ...draft, legs: summary.legs })) return shortCallExpiration ?? expiration;
    return context.getTradeOpenStockShares(draft) > 0 ? null : expiration;
}

function addDates(context: EnrichContext, draft: Draft, summary: LegSummary): void {
    const opened = context.parseDateValue(draft.openedDate || draft.entryDate || summary.openedDate);
    const closed = context.parseDateValue(draft.closedDate || draft.exitDate || (summary.closeLegs > 0 ? summary.closedDate : null));
    const shortCallExpiration = summary.nextShortCallExpiration || summary.nearestShortCallExpiration || null;
    const expiration = shownExpiration(context, draft, summary, shortCallExpiration);

    draft.pmccShortExpiration = toDateText(shortCallExpiration);
    draft.longExpirationDate = toDateText(summary.latestExpiration);
    draft.openedDate = toDateText(opened);
    draft.closedDate = toDateText(closed);
    draft.expirationDate = toDateText(expiration);
    delete draft.entryDate;
    delete draft.exitDate;
}

/** The status decides what is realized, so it is settled before anything is valued. */
function addStatus(context: EnrichContext, draft: Draft, lifecycle: LegLifecycleResult): void {
    draft.lifecycleMeta = lifecycle.meta;
    draft.lifecycleStatus = lifecycle.status;
    draft.wheelCoverage = context.getTradeWheelCoverage(draft);
    if (draft.wheelCoverage === 'uncovered') {
        draft.lifecycleStatus = 'awaiting_coverage';
    }

    const manualStatus = context.normalizeTradeStatusInput(draft.statusOverride);
    if (manualStatus) {
        draft.statusOverride = manualStatus;
        draft.status = manualStatus;
    } else {
        delete draft.statusOverride;
        draft.status = lifecycle.status;
    }
}

/** The share price to value a position with, best source first. The entry price is the last resort. */
function findSharePrice(context: EnrichContext, draft: Draft, entryPrice: number): { price: number; source: MarketPriceSource } | null {
    const ticker = String(draft.ticker || '').trim().toUpperCase();
    const sources: Array<[MarketPriceSource, number]> = [
        ['schwab-cache', Number(context.schwab?.quoteCache?.get(ticker)?.price)],
        ['live', Number(context.getCachedQuote?.(ticker)?.value?.price)],
        ['snapshot', Number(draft.marketPriceSnapshot)]
    ];
    const found = sources.find(([, price]) => isPrice(price));
    if (found) return { price: found[1], source: found[0] };
    if (!(entryPrice > 0)) return null;
    if (!context._wheelPriceFallbackWarned) {
        console.warn('[GammaLedger] No market price for wheel position(s); falling back to entry strike for unrealized P&L. Set Finnhub API key in Settings for live quotes.');
        context._wheelPriceFallbackWarned = true;
    }
    return { price: entryPrice, source: 'fallback-strike' };
}

/** Value and unrealized profit of the shares and long calls a trade still holds. */
function addHeldValue(context: EnrichContext, draft: Draft): void {
    const isShort = context.getTradeShortShares(draft) > 0;
    const holds = !context.isClosedStatus(draft.status) && (isShort
        || context.getTradeOpenStockShares(draft) > 0
        || (context.isPmccTrade(draft) && context.getNetOpenLongCallContracts(draft) > 0));
    if (!holds) {
        draft.shares = null;
        draft.effectiveCostBasis = null;
        draft.marketValue = null;
        draft.unrealizedPL = null;
        draft.longCallCarryingValue = null;
        return;
    }

    const basis = context.computeWheelEffectiveCostBasis(draft);
    // Shares sold short are no inventory: they have a value to buy back, but no cost basis.
    draft.shares = isShort ? null : basis.shares;
    draft.effectiveCostBasis = isShort ? null : roundOrNull(basis.effectiveCostBasis, 2);

    // Shares at the market price, a PMCC's long calls at cost: the share price says nothing
    // about what an option is worth. Portfolio totals use the option quote when there is one.
    draft.longCallCarryingValue = basis.longCallCost > 0 ? round(basis.longCallCost) : null;
    draft.marketValue = null;
    draft.marketPriceSource = null;
    draft.unrealizedPL = null;
    const market = findSharePrice(context, draft, (basis.assignmentCostBasis - basis.longCallCost) / basis.exactHeldShares);
    if (!market && basis.exactHeldShares !== 0) return;

    const shareValue = market && basis.exactHeldShares !== 0 ? market.price * basis.exactHeldShares : 0;
    if (market && basis.exactHeldShares !== 0) {
        draft.marketValue = round(shareValue);
        draft.marketPriceSource = market.source;
    }
    const unrealizedPL = shareValue + basis.longCallCost - basis.effectiveCostBasis;
    draft.unrealizedPL = round(unrealizedPL);
    const pl = round(unrealizedPL + context.summarizeLegRealization(draft).realizedStock);
    draft.pl = pl;
    draft.roi = calculateBasisROI(pl, isShort ? context.getPeakCapitalAtRisk(draft) : basis.effectiveCostBasis);
}

function addOutcome(draft: Draft, lifecycle: LegLifecycleResult): void {
    if (typeof lifecycle.openContractsOverride === 'number') {
        draft.openContracts = Math.max(0, lifecycle.openContractsOverride);
    }
    if (lifecycle.effectiveClosedDate) draft.closedDate = lifecycle.effectiveClosedDate;
    if (lifecycle.exitReason && !draft.exitReason) draft.exitReason = lifecycle.exitReason;

    draft.partialClose = lifecycle.meta.hasCloseActivity && lifecycle.meta.unmatchedExposure > 0;
    draft.rolledForward = lifecycle.meta.hasRollLegs;
    draft.autoExpired = lifecycle.status === 'Expired' && lifecycle.meta.expirationPassed;
}

function addReturns(context: EnrichContext, draft: Draft): void {
    draft.daysHeld = context.calculateDaysHeld(draft);
    draft.dte = context.calculateDTE(draft.expirationDate as string, draft);
    draft.weeklyROI = context.calculateWeeklyROI(draft);
    draft.monthlyROI = context.calculateMonthlyROI(draft);
    draft.annualizedROI = context.calculateAnnualizedROI(draft);
}

function addDividends(draft: Draft): void {
    const dividends = dividendsOf(draft);
    if (dividends.length) draft.dividends = dividends;
    else delete draft.dividends;
    draft.dividendTotal = sumDividends(dividends);
}

/** The order matters: each step uses fields the steps before it have set. */
export function enrichTradeData(
    this: EnrichContext,
    trade: Record<string, unknown>
): EnrichedTrade {
    const draft: Draft = { ...trade };
    delete draft.optionType;
    draft.strategy = this.getStrategyDisplayName(String(draft.strategy || '').trim());
    draft.underlyingType = this.normalizeUnderlyingType(trade.underlyingType, { fallback: 'Stock' });

    addDividends(draft);
    const summary = this.summarizeLegs(priceShareLegs(this, draft));
    dropContradictedExpiry(this, draft, summary);
    addLegTotals(this, draft, summary);
    addStrikes(this, draft, summary);
    addRisk(this, draft, summary);
    addDates(this, draft, summary);

    draft.pl = this.calculatePL(draft);
    draft.roi = this.calculateROI(draft);
    draft.maxRisk = this.calculateMaxRisk(draft);

    const lifecycle = this.determineTradeLifecycleStatus(draft, summary);
    addStatus(this, draft, lifecycle);
    addHeldValue(this, draft);
    addOutcome(draft, lifecycle);
    addReturns(this, draft);

    // Built up field by field above, so the compiler cannot see that it is complete.
    return draft as EnrichedTrade;
}
