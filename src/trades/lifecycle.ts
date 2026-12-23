// The status of a trade, worked out from its legs: open, rolling, assigned, closed or expired.

import type { LegSummary } from '@types-gl/leg-summary'
import type { LegLifecycleResult } from '@types-gl/lifecycle'
import type { ExitReason } from '@types-gl/common'
import { matchAssignedPuts, matchCalledAwayCalls } from './assignment'
import { isPastExpiryCutoff } from '@utils/dates'

interface LifecycleContext {
    normalizeLegType(type: unknown): string
    getLegMultiplier(leg: Record<string, unknown>): number
    buildLegLifecycleKey(leg: Record<string, unknown>): string
    getNormalizedLegOrderType(leg: Record<string, unknown>): string
    getNetOpenShortCalls(legs: unknown[]): { contracts: number; details: unknown[] }
    parseDateValue(value: unknown): Date | null
    isAssignmentTrade(trade: Record<string, unknown>): boolean
    // Properties
    currentDate: Date
}

export function determineTradeLifecycleStatus(
    this: LifecycleContext,
    trade: Record<string, unknown> = {},
    summary: LegSummary = {} as LegSummary
): LegLifecycleResult {
    const legs = Array.isArray(summary?.legs) ? summary.legs : [];
    const result: LegLifecycleResult = {
        status: 'Open',
        exitReason: null,
        effectiveClosedDate: null,
        openContractsOverride: undefined,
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

    if (legs.length === 0) {
        return result;
    }

    const pairMap = new Map<string, { longOpen: number; longClose: number; shortOpen: number; shortClose: number }>();
    let hasCloseActivity = false;
    let hasAssignmentEvent = false;
    let hasCashSettlementEvent = false;

    // Track stock position separately (stocks don't expire)
    let stockBought = 0;
    let stockSold = 0;
    let sharesShort = 0;
    legs.forEach((leg) => {
        const quantity = Math.abs(Number(leg.quantity) || 0);
        if (!quantity) {
            return;
        }

        const orderType = this.getNormalizedLegOrderType(leg as unknown as Record<string, unknown>);
        const legType = this.normalizeLegType(leg.type);

        // Track stock positions separately — do not add to pairMap.
        if (legType === 'STOCK') {
            const stockMultiplier = this.getLegMultiplier(leg as unknown as Record<string, unknown>);
            const shares = quantity * stockMultiplier;
            if (orderType === 'BTO') {
                stockBought += shares;
            } else if (orderType === 'STC') {
                stockSold += shares;
                hasCloseActivity = true;
            } else if (orderType === 'STO') {
                sharesShort += shares;
            } else {
                sharesShort -= shares;
                hasCloseActivity = true;
            }
            if (leg.isAssignment) hasAssignmentEvent = true;
            return;
        }

        // Cash settlement legs
        if (legType === 'CASH' && (orderType === 'BTC' || orderType === 'STC')) {
            hasCashSettlementEvent = true;
            hasAssignmentEvent = true;
            hasCloseActivity = true;

            const cashStrike = Number(leg.strike);
            const hasStrike = Number.isFinite(cashStrike) && cashStrike > 0;

            pairMap.forEach((bucket, key) => {
                const parts = key.split('|');
                const keyStrike = parseFloat(parts[1]);
                if (hasStrike && Number.isFinite(keyStrike) && Math.abs(keyStrike - cashStrike) > 0.01) {
                    return;
                }
                if (orderType === 'BTC') {
                    const unmatched = bucket.shortOpen - bucket.shortClose;
                    if (unmatched > 0) {
                        bucket.shortClose += Math.min(unmatched, quantity);
                    }
                }
                if (orderType === 'STC') {
                    const unmatched = bucket.longOpen - bucket.longClose;
                    if (unmatched > 0) {
                        bucket.longClose += Math.min(unmatched, quantity);
                    }
                }
            });
            return;
        }

        const key = this.buildLegLifecycleKey(leg as unknown as Record<string, unknown>);
        if (!pairMap.has(key)) {
            pairMap.set(key, { longOpen: 0, longClose: 0, shortOpen: 0, shortClose: 0 });
        }

        const bucket = pairMap.get(key)!;

        switch (orderType) {
            case 'BTO': bucket.longOpen += quantity; break;
            case 'STC': bucket.longClose += quantity; hasCloseActivity = true; break;
            case 'STO': bucket.shortOpen += quantity; break;
            case 'BTC': bucket.shortClose += quantity; hasCloseActivity = true; break;
        }

        if (leg.isAssignment) hasAssignmentEvent = true;
    });

    const hasOpenStockPosition = stockBought > stockSold;
    const hasOpenShares = hasOpenStockPosition || sharesShort > 0;

    if (stockBought > 0) {
        hasAssignmentEvent = true;

        matchAssignedPuts(legs, leg => this.buildLegLifecycleKey(leg as unknown as Record<string, unknown>))
            .forEach((contracts, key) => {
                const bucket = pairMap.get(key);
                if (!bucket) return;
                bucket.shortClose += contracts;
                hasCloseActivity = true;
            });
    }

    if (stockBought > 0 && stockSold > 0) {
        matchCalledAwayCalls(legs, leg => this.buildLegLifecycleKey(leg as unknown as Record<string, unknown>))
            .contracts.forEach((contracts, key) => {
                const bucket = pairMap.get(key);
                if (!bucket) return;
                bucket.shortClose += contracts;
                hasCloseActivity = true;
            });
    }

    const now = this.currentDate;

    // A contract that reached its expiration without an explicit closing leg is
    // terminated, not live exposure. Split the two apart so a wing the user let
    // run out (e.g. the long put of a spread that expired worthless months ago)
    // can't pin an otherwise-flat trade in "Rolling" forever.
    const contractExpired = (lifecycleKey: string): boolean => {
        const expiration = lifecycleKey.split('|')[2] || '';
        return isPastExpiryCutoff(this.parseDateValue(expiration), now);
    };

    let matchedPairs = 0;
    let allPairsMatched = true;
    let unmatchedExposure = 0;
    let liveUnmatchedExposure = 0;
    let lastExpiredExposureDate = '';
    // An open contract dated in the future. While one exists the trade cannot
    // have expired, even if the trade-level date (a PMCC's short call, or a
    // saved date from before a roll) has passed.
    let hasLiveContract = false;

    pairMap.forEach((bucket, key) => {
        const longDiff = Math.abs(bucket.longOpen - bucket.longClose);
        const shortDiff = Math.abs(bucket.shortOpen - bucket.shortClose);
        matchedPairs += Math.min(bucket.longOpen, bucket.longClose) + Math.min(bucket.shortOpen, bucket.shortClose);
        const diff = longDiff + shortDiff;
        if (diff <= 0) return;
        allPairsMatched = false;
        unmatchedExposure += diff;
        if (contractExpired(key)) {
            const expiration = key.split('|')[2] || '';
            if (expiration > lastExpiredExposureDate) lastExpiredExposureDate = expiration;
        } else {
            liveUnmatchedExposure += diff;
            if (this.parseDateValue(key.split('|')[2])) hasLiveContract = true;
        }
    });

    const expirationDate = this.parseDateValue((trade.expirationDate as string) || summary.latestExpiration);
    const expirationPassed = isPastExpiryCutoff(expirationDate, now);

    const lastActivityDate = summary.closedDate instanceof Date
        ? summary.closedDate
        : this.parseDateValue(trade.closedDate as string);
    const activityAfterExpiration = expirationPassed && lastActivityDate && expirationDate
        ? lastActivityDate.getTime() >= expirationDate.getTime()
        : false;

    result.meta = {
        matchedPairs,
        unmatchedExposure,
        expirationPassed,
        hasRollLegs: summary.rollLegs > 0,
        hasCloseActivity,
        hasAssignmentEvent,
        hasCashSettlementEvent,
        activityAfterExpiration: Boolean(activityAfterExpiration),
        hasOpenStockPosition
    };

    if (!hasAssignmentEvent && this.isAssignmentTrade(trade)) {
        hasAssignmentEvent = true;
    }

    if (hasCashSettlementEvent) {
        result.status = 'Closed';
        result.exitReason = ((trade.exitReason as string) || 'Cash Settlement') as ExitReason;
        result.openContractsOverride = 0;
        if (lastActivityDate) {
            result.effectiveClosedDate = lastActivityDate.toISOString().slice(0, 10);
        }
        return result;
    }

    if (hasAssignmentEvent && !hasOpenStockPosition && stockBought > 0 && liveUnmatchedExposure === 0) {
        result.status = 'Closed';
        result.exitReason = ((trade.exitReason as string) || 'Assignment resolved') as ExitReason;
        result.openContractsOverride = 0;
        if (lastActivityDate) {
            result.effectiveClosedDate = lastActivityDate.toISOString().slice(0, 10);
        }
        return result;
    }

    // Shares sold at market while a contract is still running: only that contract is left.
    if (hasAssignmentEvent && !hasOpenStockPosition && stockBought > 0) {
        result.status = 'Rolling';
        return result;
    }

    if (hasAssignmentEvent && !hasOpenStockPosition) {
        result.status = 'Assigned';
        result.exitReason = ((trade.exitReason as string) || 'Assigned') as ExitReason;
        result.openContractsOverride = 0;
        if (lastActivityDate) {
            result.effectiveClosedDate = lastActivityDate.toISOString().slice(0, 10);
        }
        return result;
    }

    if (hasAssignmentEvent && hasOpenStockPosition) {
        const shortCallContracts = this.getNetOpenShortCalls(legs).contracts;
        if (shortCallContracts > 0) {
            result.status = 'Open';
            result.exitReason = null;
            return result;
        }
        result.status = 'Assigned';
        result.exitReason = null;
        return result;
    }

    if (allPairsMatched || unmatchedExposure === 0) {
        if (hasOpenShares) {
            result.status = 'Open';
            return result;
        }
        result.status = 'Closed';
        result.openContractsOverride = 0;
        if (lastActivityDate) {
            result.effectiveClosedDate = lastActivityDate.toISOString().slice(0, 10);
        }
        return result;
    }

    if (expirationPassed && !hasLiveContract && !hasAssignmentEvent && !hasOpenShares) {
        result.status = 'Expired';
        if (!trade.exitReason) {
            result.exitReason = 'Expired OTM';
        }
        result.openContractsOverride = 0;
        if (expirationDate) {
            result.effectiveClosedDate = expirationDate.toISOString().slice(0, 10);
        }
        return result;
    }

    // Every unmatched contract has already expired — there is nothing left to
    // roll or mark to market, so terminate rather than falling through to
    // "Rolling". Label it by whichever event flattened the position last: an
    // expiration that outlived the final closing fill means the trade expired,
    // otherwise the closing fill is what ended it.
    if (liveUnmatchedExposure === 0 && !hasOpenShares && !hasAssignmentEvent) {
        const expiredLast = !lastActivityDate || lastExpiredExposureDate > lastActivityDate.toISOString().slice(0, 10);
        result.openContractsOverride = 0;
        if (expiredLast) {
            result.status = 'Expired';
            result.exitReason = ((trade.exitReason as string) || 'Expired OTM') as ExitReason;
            result.effectiveClosedDate = lastExpiredExposureDate;
        } else {
            result.status = 'Closed';
            result.exitReason = ((trade.exitReason as string) || null) as ExitReason;
            if (lastActivityDate) {
                result.effectiveClosedDate = lastActivityDate.toISOString().slice(0, 10);
            }
        }
        return result;
    }

    if (hasCloseActivity) {
        result.status = 'Rolling';
        return result;
    }

    result.status = 'Open';
    return result;
}
