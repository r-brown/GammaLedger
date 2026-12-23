// What the legs of a trade add up to, and which contracts are still open.

import { reused, type ReuseContext } from '@calculations/reuse'
import type { OpenLot } from '@calculations/lots'
import type { NormalizedLeg } from '@types-gl/leg'
import type { LegSummary } from '@types-gl/leg-summary'
import { isPastExpiryCutoff } from '@utils/dates'

interface VerticalSpreadInfo {
    width: number
    multiplier: number
    contracts: number
}

type AnyLeg = NormalizedLeg | Record<string, unknown>

/** What these functions use from the app. */
interface LegSummaryContext extends ReuseContext {
    getLegAction(leg: AnyLeg): string
    getLegSide(leg: AnyLeg): string
    normalizeLegSide(side: unknown): string
    getLegMultiplier(leg: AnyLeg): number
    normalizeLeg(leg: Record<string, unknown>, index?: number): NormalizedLeg
    calculateLegCashFlow(leg: AnyLeg): number
    buildLegLifecycleKey(leg: AnyLeg): string
    computeMaxRiskUsingFormula(trade: Record<string, unknown>, summary: LegSummary): number
    summarizeLegRealization(trade: Record<string, unknown> | null | undefined): { realizedStock: number; hasOpenGroups: boolean; openLots: OpenLot[] }
    // Properties
    currentDate: Date
}

/** One normalized leg with the facts every step below needs. */
interface LegFacts {
    leg: NormalizedLeg
    action: string
    side: string
    quantity: number
    cashFlow: number
}

function emptySummary(): LegSummary {
    return {
        legs: [],
        legsCount: 0,
        openLegs: 0,
        closeLegs: 0,
        rollLegs: 0,
        totalFees: 0,
        totalDebit: 0,
        totalCredit: 0,
        cashFlow: 0,
        openCashFlow: 0,
        closeCashFlow: 0,
        openedDate: null,
        closedDate: null,
        earliestExpiration: null,
        latestExpiration: null,
        primaryLeg: null,
        openContracts: 0,
        closeContracts: 0,
        capitalAtRisk: 0,
        entryPrice: null,
        exitPrice: null,
        openCreditGross: 0,
        openDebitGross: 0,
        openFees: 0,
        openBaseContracts: 0,
        verticalSpread: null,
        nearestShortCallExpiration: null,
        nextShortCallExpiration: null,
        activeOpenLegs: [],
        hasClosedOutOpenLegs: false
    };
}

function readLegFacts(context: LegSummaryContext, leg: NormalizedLeg, original: Record<string, unknown> | null): LegFacts {
    return {
        leg,
        action: context.getLegAction(leg),
        side: context.normalizeLegSide(original?.side) === 'ROLL' ? 'ROLL' : context.getLegSide(leg),
        quantity: Math.abs(leg.quantity),
        cashFlow: context.calculateLegCashFlow(leg)
    };
}

/** Counts, contracts, fees and cash of all legs. */
function addTotals(context: LegSummaryContext, summary: LegSummary, { leg, action, side, quantity, cashFlow }: LegFacts): void {
    summary.cashFlow += cashFlow;
    summary.totalFees += leg.fees;
    if (action === 'BUY') {
        summary.totalDebit += Math.abs(cashFlow + leg.fees);
    } else {
        summary.totalCredit += Math.abs(cashFlow + leg.fees);
    }

    if (!quantity) return;
    if (side === 'OPEN') {
        summary.openLegs += 1;
        summary.openContracts += quantity;
        summary.openCashFlow += cashFlow;
        summary.openFees += leg.fees;
        const grossPremium = Math.abs(leg.premium) * context.getLegMultiplier(leg) * quantity;
        if (action === 'SELL') {
            summary.openCreditGross += grossPremium;
        } else {
            summary.openDebitGross += grossPremium;
        }
    } else if (side === 'CLOSE') {
        summary.closeLegs += 1;
        summary.closeContracts += quantity;
        summary.closeCashFlow += cashFlow;
    } else if (side === 'ROLL') {
        summary.rollLegs += 1;
    }
}

function validDate(value: string): Date | null {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
}

/** First and last fill, first and last expiration. */
function addDates(summary: LegSummary, leg: NormalizedLeg): void {
    const executed = validDate(leg.executionDate);
    if (executed) {
        if (!summary.openedDate || executed < summary.openedDate) summary.openedDate = executed;
        if (!summary.closedDate || executed > summary.closedDate) summary.closedDate = executed;
    }
    const expires = validDate(leg.expirationDate);
    if (expires) {
        if (!summary.earliestExpiration || expires < summary.earliestExpiration) summary.earliestExpiration = expires;
        if (!summary.latestExpiration || expires > summary.latestExpiration) summary.latestExpiration = expires;
    }
}

/** Expiration of the short calls still open: the first one, and the first that has not passed. */
function addShortCallExpirations(summary: LegSummary, facts: LegFacts[], now: Date): void {
    const contracts = new Map<string, number>();
    for (const { leg, action, side, quantity } of facts) {
        if (leg.type !== 'CALL' || !validDate(leg.expirationDate)) continue;
        const key = `${leg.strike}|${leg.expirationDate}`;
        if (action === 'SELL' && side === 'OPEN') {
            contracts.set(key, (contracts.get(key) || 0) + quantity);
        } else if ((action === 'SELL' || action === 'BUY') && side === 'CLOSE') {
            contracts.set(key, (contracts.get(key) || 0) - quantity);
        }
    }

    contracts.forEach((open, key) => {
        if (open <= 0) return;
        const expires = new Date(key.split('|')[1]);
        if (!summary.nearestShortCallExpiration || expires < summary.nearestShortCallExpiration) {
            summary.nearestShortCallExpiration = expires;
        }
        if (isPastExpiryCutoff(expires, now)) return;
        if (!summary.nextShortCallExpiration || expires < summary.nextShortCallExpiration) {
            summary.nextShortCallExpiration = expires;
        }
    });
}

/** The option legs that are still open after closes, the latest opened first, and whether any were closed. */
function findActiveOpenLegs(context: LegSummaryContext, legs: NormalizedLeg[]): { activeOpenLegs: NormalizedLeg[]; hasClosedOutOpenLegs: boolean } {
    const contracts = new Map<string, { openQty: number; closeQty: number; openLegs: NormalizedLeg[] }>();
    for (const leg of legs) {
        const quantity = Math.abs(leg.quantity);
        if (!['CALL', 'PUT'].includes(leg.type) || !quantity) continue;
        const key = context.buildLegLifecycleKey(leg);
        if (!contracts.has(key)) contracts.set(key, { openQty: 0, closeQty: 0, openLegs: [] });
        const entry = contracts.get(key)!;
        const side = context.getLegSide(leg);
        if (side === 'OPEN') {
            entry.openQty += quantity;
            entry.openLegs.push(leg);
        } else if (side === 'CLOSE') {
            entry.closeQty += quantity;
        }
    }

    const activeOpenLegs: NormalizedLeg[] = [];
    let hasClosedOutOpenLegs = false;
    contracts.forEach(({ openQty, closeQty, openLegs }) => {
        if (openQty > 0 && closeQty > 0) hasClosedOutOpenLegs = true;
        let remaining = openQty - closeQty;
        for (const leg of openLegs.toReversed()) {
            if (remaining <= 0) break;
            const quantity = Math.min(Math.abs(leg.quantity), remaining);
            activeOpenLegs.push({ ...leg, quantity });
            remaining -= quantity;
        }
    });
    return { activeOpenLegs, hasClosedOutOpenLegs };
}

/** The most contracts opened at one strike and expiration. */
function largestContractCount(context: LegSummaryContext, openLegs: NormalizedLeg[]): number {
    const contracts = new Map<string, number>();
    for (const leg of openLegs) {
        const key = context.buildLegLifecycleKey(leg);
        contracts.set(key, (contracts.get(key) || 0) + Math.abs(leg.quantity));
    }
    return Math.max(0, ...contracts.values());
}

/** After a roll or partial close, the entry figures describe only what is still open. */
function useActiveLegsForEntry(context: LegSummaryContext, summary: LegSummary): void {
    const { activeOpenLegs } = summary;
    summary.openCreditGross = 0;
    summary.openDebitGross = 0;
    summary.openFees = 0;
    summary.openCashFlow = 0;
    for (const leg of activeOpenLegs) {
        summary.openCashFlow += context.calculateLegCashFlow(leg);
        summary.openFees += leg.fees;
        const grossPremium = Math.abs(leg.premium) * context.getLegMultiplier(leg) * Math.abs(leg.quantity);
        if (context.getLegAction(leg) === 'SELL') summary.openCreditGross += grossPremium;
        else summary.openDebitGross += grossPremium;
    }
    summary.openBaseContracts = largestContractCount(context, activeOpenLegs);
    summary.primaryLeg = activeOpenLegs.find(leg => context.getLegAction(leg) === 'SELL' && Number.isFinite(Number(leg.strike)))
        ?? activeOpenLegs[0];
}

/** The first bought and sold option of one type and expiration at different strikes. */
function findVerticalSpread(context: LegSummaryContext, openLegs: NormalizedLeg[]): VerticalSpreadInfo | null {
    const groups = new Map<string, NormalizedLeg[]>();
    for (const leg of openLegs) {
        if (!['CALL', 'PUT'].includes(leg.type) || !Number.isFinite(Number(leg.strike))) continue;
        const key = `${leg.type}|${leg.expirationDate || ''}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(leg);
    }

    for (const legs of groups.values()) {
        const contractsOf = (action: string): number => legs
            .filter(leg => context.getLegAction(leg) === action)
            .reduce((sum, leg) => sum + Math.abs(leg.quantity), 0);
        const contracts = Math.min(contractsOf('BUY'), contractsOf('SELL'));
        const strikes = legs.map(leg => Number(leg.strike));
        const width = Math.max(...strikes) - Math.min(...strikes);
        if (contracts > 0 && width > 0) return { width, multiplier: context.getLegMultiplier(legs[0]), contracts };
    }
    return null;
}

/** Entry and exit price per share, over all contracts. */
function addPrices(context: LegSummaryContext, summary: LegSummary, primaryLeg: NormalizedLeg): void {
    const multiplier = context.getLegMultiplier(primaryLeg);
    const entryContracts = summary.verticalSpread?.contracts || summary.openBaseContracts
        || summary.openContracts || Math.abs(primaryLeg.quantity) || 1;
    summary.entryPrice = Math.abs(summary.openCashFlow) / (entryContracts * multiplier);
    if (summary.closeContracts > 0) {
        summary.exitPrice = Math.abs(summary.closeCashFlow) / (summary.closeContracts * multiplier);
    }
}

export function summarizeLegs(this: LegSummaryContext, legs: unknown[] = []): LegSummary {
    return reused(this, 'legs', legs, () => computeSummary.call(this, legs));
}

function computeSummary(this: LegSummaryContext, legs: unknown[]): LegSummary {
    const summary = emptySummary();
    if (!Array.isArray(legs) || legs.length === 0) {
        return summary;
    }

    const originals = legs as Record<string, unknown>[];
    summary.legs = originals.map((leg, index) => this.normalizeLeg(leg, index));
    summary.legsCount = summary.legs.length;
    const facts = summary.legs.map((leg, index) => readLegFacts(this, leg, originals[index]));
    for (const fact of facts) {
        addTotals(this, summary, fact);
        addDates(summary, fact.leg);
    }
    addShortCallExpirations(summary, facts, this.currentDate);

    let openLegs = facts.filter(({ side, quantity }) => side === 'OPEN' && quantity).map(({ leg }) => leg);
    summary.primaryLeg = facts.find(({ side }) => side !== 'CLOSE')?.leg ?? summary.legs[0];
    summary.openBaseContracts = largestContractCount(this, openLegs);

    Object.assign(summary, findActiveOpenLegs(this, summary.legs));
    if (summary.hasClosedOutOpenLegs && summary.activeOpenLegs.length > 0) {
        useActiveLegsForEntry(this, summary);
        openLegs = summary.activeOpenLegs;
    }

    summary.verticalSpread = findVerticalSpread(this, openLegs);
    addPrices(this, summary, summary.primaryLeg);
    summary.capitalAtRisk = this.computeMaxRiskUsingFormula({ legs: summary.legs }, summary);

    return summary;
}

/** True while an option contract is open: not closed, assigned, called away or expired. */
export function hasNetOpenOptionLegs(
    this: LegSummaryContext,
    trade: Record<string, unknown> = {}
): boolean {
    return this.summarizeLegRealization(trade).hasOpenGroups;
}

/** True while a short option contract is open. */
export function hasNonExpiredOpenShortOptions(
    this: LegSummaryContext,
    trade: Record<string, unknown> = {}
): boolean {
    return this.summarizeLegRealization(trade).openLots.some(lot => lot.type !== 'STOCK' && lot.side === 'short');
}

/** Option contracts still open: not closed, assigned, called away or expired. */
export function getNetOpenOptionContracts(
    this: LegSummaryContext,
    legs: unknown[] = []
): number {
    return this.summarizeLegRealization({ legs }).openLots
        .reduce((sum, lot) => lot.type === 'STOCK' ? sum : sum + lot.quantity, 0);
}

export function getNetOpenShortCalls(
    this: LegSummaryContext,
    legs: unknown[] = []
): { contracts: number; details: Array<{ strike: number; expiration: string; contracts: number }> } {
    const open = new Map<string, { strike: number; expiration: string; contracts: number }>();
    for (const lot of this.summarizeLegRealization({ legs }).openLots) {
        if (lot.type !== 'CALL' || lot.side !== 'short') continue;
        const strike = Number(lot.key.split('|')[1]);
        const id = `${strike}|${lot.expiration}`;
        const entry = open.get(id) ?? { strike, expiration: lot.expiration, contracts: 0 };
        entry.contracts += lot.quantity;
        open.set(id, entry);
    }
    const details = [...open.values()];
    return { contracts: details.reduce((sum, entry) => sum + entry.contracts, 0), details };
}
