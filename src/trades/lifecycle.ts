// The status of a trade, worked out from its legs: open, rolling, assigned, closed or expired.

import type { NormalizedLeg } from '@types-gl/leg'
import type { LegSummary } from '@types-gl/leg-summary'
import type { LegLifecycleResult } from '@types-gl/lifecycle'
import type { ExitReason } from '@types-gl/common'
import { matchAssignedPuts, matchCalledAwayCalls } from './assignment'
import { isPastExpiryCutoff } from '@utils/dates'
import { roundShares } from './wheel'

type AnyLeg = NormalizedLeg | Record<string, unknown>

/** What these functions use from the app. */
interface LifecycleContext {
    normalizeLegType(type: unknown): string
    getLegMultiplier(leg: AnyLeg): number
    buildLegLifecycleKey(leg: AnyLeg): string
    getNormalizedLegOrderType(leg: AnyLeg): string
    getNetOpenShortCalls(legs: unknown[]): { contracts: number; details: unknown[] }
    parseDateValue(value: unknown): Date | null
    isAssignmentTrade(trade: Record<string, unknown>): boolean
    // Properties
    currentDate: Date
}

/** Contracts opened and closed at one strike and expiration. */
interface ContractFills {
    longOpen: number
    longClose: number
    shortOpen: number
    shortClose: number
}

/** What happened to the contracts and shares of a trade. */
interface Activity {
    /** Per lifecycle key: type, strike, expiration and multiplier. */
    contracts: Map<string, ContractFills>
    // Shares are counted apart from contracts: they do not expire.
    sharesBought: number
    sharesSold: number
    sharesShort: number
    hasCloseActivity: boolean
    hasAssignmentEvent: boolean
    hasCashSettlementEvent: boolean
}

/** Contracts without a matching close. */
interface Exposure {
    matchedPairs: number
    unmatched: number
    /** Unmatched and not expired yet. */
    liveUnmatched: number
    lastExpiredDate: string
    /**
     * An open contract dated in the future. While one exists the trade cannot
     * have expired, even if the trade-level date (a PMCC's short call, or a
     * saved date from before a roll) has passed.
     */
    hasLiveContract: boolean
}

type Outcome = Pick<LegLifecycleResult, 'status' | 'exitReason' | 'effectiveClosedDate' | 'openContractsOverride'>

const toDateText = (date: Date | null): string | null => date ? date.toISOString().slice(0, 10) : null;

const running = (status: 'Open' | 'Rolling' | 'Assigned'): Outcome =>
    ({ status, exitReason: null, effectiveClosedDate: null, openContractsOverride: undefined });

const ended = (status: 'Closed' | 'Expired' | 'Assigned', exitReason: string | null, closedDate: string | null): Outcome =>
    ({ status, exitReason: exitReason as ExitReason, effectiveClosedDate: closedDate, openContractsOverride: 0 });

function addShares(activity: Activity, orderType: string, shares: number): void {
    if (orderType === 'BTO') {
        activity.sharesBought = roundShares(activity.sharesBought + shares);
    } else if (orderType === 'STC') {
        activity.sharesSold = roundShares(activity.sharesSold + shares);
        activity.hasCloseActivity = true;
    } else if (orderType === 'STO') {
        activity.sharesShort = roundShares(activity.sharesShort + shares);
    } else {
        activity.sharesShort = roundShares(activity.sharesShort - shares);
        activity.hasCloseActivity = true;
    }
}

/** A cash settlement closes the contracts at its strike, or all of them when it names none. */
function settleInCash(activity: Activity, orderType: string, strike: number, quantity: number): void {
    activity.hasCashSettlementEvent = true;
    activity.hasAssignmentEvent = true;
    activity.hasCloseActivity = true;

    activity.contracts.forEach((fills, key) => {
        const contractStrike = parseFloat(key.split('|')[1]);
        if (strike > 0 && Number.isFinite(contractStrike) && Math.abs(contractStrike - strike) > 0.01) return;
        if (orderType === 'BTC') {
            fills.shortClose += Math.max(0, Math.min(fills.shortOpen - fills.shortClose, quantity));
        } else {
            fills.longClose += Math.max(0, Math.min(fills.longOpen - fills.longClose, quantity));
        }
    });
}

function addContracts(activity: Activity, key: string, orderType: string, quantity: number): void {
    if (!activity.contracts.has(key)) {
        activity.contracts.set(key, { longOpen: 0, longClose: 0, shortOpen: 0, shortClose: 0 });
    }
    const fills = activity.contracts.get(key)!;
    switch (orderType) {
        case 'BTO': fills.longOpen += quantity; break;
        case 'STC': fills.longClose += quantity; activity.hasCloseActivity = true; break;
        case 'STO': fills.shortOpen += quantity; break;
        case 'BTC': fills.shortClose += quantity; activity.hasCloseActivity = true; break;
    }
}

/** Assigned puts and called-away calls end with a share trade, not with a closing leg of their own. */
function closeAssignedContracts(context: LifecycleContext, activity: Activity, legs: NormalizedLeg[]): void {
    if (activity.sharesBought <= 0) return;
    activity.hasAssignmentEvent = true;

    const keyOf = (leg: AnyLeg): string => context.buildLegLifecycleKey(leg);
    const close = (contracts: number, key: string): void => {
        const fills = activity.contracts.get(key);
        if (!fills) return;
        fills.shortClose += contracts;
        activity.hasCloseActivity = true;
    };
    matchAssignedPuts(legs, keyOf).forEach(close);
    if (activity.sharesSold > 0) matchCalledAwayCalls(legs, keyOf).contracts.forEach(close);
}

function readActivity(context: LifecycleContext, legs: NormalizedLeg[]): Activity {
    const activity: Activity = {
        contracts: new Map(),
        sharesBought: 0,
        sharesSold: 0,
        sharesShort: 0,
        hasCloseActivity: false,
        hasAssignmentEvent: false,
        hasCashSettlementEvent: false
    };
    for (const leg of legs) {
        const quantity = Math.abs(Number(leg.quantity) || 0);
        if (!quantity) continue;

        const orderType = context.getNormalizedLegOrderType(leg);
        const type = context.normalizeLegType(leg.type);
        if (type === 'CASH' && (orderType === 'BTC' || orderType === 'STC')) {
            settleInCash(activity, orderType, Number(leg.strike), quantity);
            continue;
        }
        if (type === 'STOCK') {
            addShares(activity, orderType, quantity * context.getLegMultiplier(leg));
        } else {
            addContracts(activity, context.buildLegLifecycleKey(leg), orderType, quantity);
        }
        if (leg.isAssignment) activity.hasAssignmentEvent = true;
    }
    closeAssignedContracts(context, activity, legs);
    return activity;
}

/**
 * A contract that reached its expiration without an explicit closing leg is
 * terminated, not live exposure. The two are kept apart so a wing the user let
 * run out (e.g. the long put of a spread that expired worthless months ago)
 * can't pin an otherwise-flat trade in "Rolling" forever.
 */
function measureExposure(context: LifecycleContext, contracts: Map<string, ContractFills>): Exposure {
    const exposure: Exposure = { matchedPairs: 0, unmatched: 0, liveUnmatched: 0, lastExpiredDate: '', hasLiveContract: false };
    const now = context.currentDate;
    contracts.forEach(({ longOpen, longClose, shortOpen, shortClose }, key) => {
        exposure.matchedPairs += Math.min(longOpen, longClose) + Math.min(shortOpen, shortClose);
        const unmatched = Math.abs(longOpen - longClose) + Math.abs(shortOpen - shortClose);
        if (unmatched <= 0) return;
        exposure.unmatched += unmatched;

        const expiration = key.split('|')[2] || '';
        const expirationDate = context.parseDateValue(expiration);
        if (isPastExpiryCutoff(expirationDate, now)) {
            if (expiration > exposure.lastExpiredDate) exposure.lastExpiredDate = expiration;
        } else {
            exposure.liveUnmatched += unmatched;
            if (expirationDate) exposure.hasLiveContract = true;
        }
    });
    return exposure;
}

/** The status of a trade whose option was assigned, or that bought shares. */
function assignedOutcome(context: LifecycleContext, legs: NormalizedLeg[], activity: Activity, exposure: Exposure, exitReason: string, lastActivity: string | null): Outcome {
    if (activity.sharesBought > activity.sharesSold) {
        return running(context.getNetOpenShortCalls(legs).contracts > 0 ? 'Open' : 'Assigned');
    }
    if (activity.sharesBought > 0) {
        // Shares sold at market while a contract is still running: only that contract is left.
        return exposure.liveUnmatched > 0 ? running('Rolling') : ended('Closed', exitReason || 'Assignment resolved', lastActivity);
    }
    return ended('Assigned', exitReason || 'Assigned', lastActivity);
}

export function determineTradeLifecycleStatus(
    this: LifecycleContext,
    trade: Record<string, unknown> = {},
    summary: LegSummary = {} as LegSummary
): LegLifecycleResult {
    const legs = Array.isArray(summary?.legs) ? summary.legs : [];
    if (legs.length === 0) {
        return {
            ...running('Open'),
            meta: {
                matchedPairs: 0,
                unmatchedExposure: 0,
                expirationPassed: false,
                hasRollLegs: false,
                hasCloseActivity: false,
                hasAssignmentEvent: false,
                hasOpenStockPosition: false,
                hasCashSettlementEvent: false,
                activityAfterExpiration: false
            }
        };
    }

    const activity = readActivity(this, legs);
    const exposure = measureExposure(this, activity.contracts);
    const hasOpenStockPosition = activity.sharesBought > activity.sharesSold;
    const hasOpenShares = hasOpenStockPosition || activity.sharesShort > 0;

    const expirationDate = this.parseDateValue(trade.expirationDate || summary.latestExpiration);
    const expirationPassed = isPastExpiryCutoff(expirationDate, this.currentDate);
    const lastActivityDate = summary.closedDate instanceof Date ? summary.closedDate : this.parseDateValue(trade.closedDate);
    const lastActivity = toDateText(lastActivityDate);

    const meta: LegLifecycleResult['meta'] = {
        matchedPairs: exposure.matchedPairs,
        unmatchedExposure: exposure.unmatched,
        expirationPassed,
        hasRollLegs: summary.rollLegs > 0,
        hasCloseActivity: activity.hasCloseActivity,
        hasAssignmentEvent: activity.hasAssignmentEvent,
        hasCashSettlementEvent: activity.hasCashSettlementEvent,
        activityAfterExpiration: Boolean(expirationPassed && lastActivityDate && expirationDate
            && lastActivityDate.getTime() >= expirationDate.getTime()),
        hasOpenStockPosition
    };

    const savedReason = (trade.exitReason as string) || '';
    const decide = (): Outcome => {
        if (activity.hasCashSettlementEvent) return ended('Closed', savedReason || 'Cash Settlement', lastActivity);
        if (activity.hasAssignmentEvent || this.isAssignmentTrade(trade)) {
            return assignedOutcome(this, legs, activity, exposure, savedReason, lastActivity);
        }
        if (exposure.unmatched === 0) return hasOpenShares ? running('Open') : ended('Closed', null, lastActivity);
        if (!hasOpenShares) {
            if (expirationPassed && !exposure.hasLiveContract) {
                return ended('Expired', savedReason ? null : 'Expired OTM', toDateText(expirationDate));
            }
            // Every unmatched contract has already expired, so nothing is left to roll or to value.
            // The later event names the end: an expiration after the last fill means it expired.
            if (exposure.liveUnmatched === 0) {
                return !lastActivity || exposure.lastExpiredDate > lastActivity
                    ? ended('Expired', savedReason || 'Expired OTM', exposure.lastExpiredDate)
                    : ended('Closed', savedReason || null, lastActivity);
            }
        }
        return running(activity.hasCloseActivity ? 'Rolling' : 'Open');
    };
    return { ...decide(), meta };
}
