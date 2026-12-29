// Wheel and PMCC positions: shares, cost basis, premium collected and call coverage.

import type { DollarAmount } from '@types-gl/common'
import type { EnrichedTrade } from '@types-gl/trade'
import type { NormalizedLeg } from '@types-gl/leg'
import type { AssignmentRecord, AssignmentStats } from '@types-gl/stats'
import { dividendTotalOf } from '@trades/dividends'
import { roundShares } from '@trades/wheel'

interface AssignmentStatsContext {
    // Status helpers
    isClosedStatus(status: string | null | undefined): boolean
    isPmccTrade(trade: EnrichedTrade): boolean
    getNetOpenShortCalls(legs: NormalizedLeg[]): { contracts: number; details: AssignmentRecord['activeShortCallDetails'] }
    computeWheelEffectiveCostBasis(trade: EnrichedTrade): { shares: number; assignmentCostBasis: number; effectiveCostBasis: number }
    // Leg helpers
    getLegAction(leg: NormalizedLeg): string
    getLegSide(leg: NormalizedLeg): string
    getLegMultiplier(leg: NormalizedLeg): number
    calculateLegCashFlow(leg: NormalizedLeg): number
    // Date / format helpers
    parseDateValue(value: unknown): Date | null
    formatDate(dateString: string): string
}

export function calculateAssignmentStats(this: AssignmentStatsContext, assignedTrades: EnrichedTrade[]): AssignmentStats {
    const assignments = assignedTrades
        .map((trade): AssignmentRecord => {
        // Everything in this table that is not a PMCC is treated as a wheel, also an assigned put
        // whose shares are booked in a trade of their own.
        const positionType = this.isPmccTrade(trade) ? 'pmcc' : 'wheel';

        const normalizedLegs = trade.legs.map(leg => {
            const type: string = leg.type;
            const action = this.getLegAction(leg);
            const side = this.getLegSide(leg);
            const executionDate = this.parseDateValue(leg.executionDate);
            const quantity = Math.abs(leg.quantity);
            const multiplier = this.getLegMultiplier(leg);
            const premium = leg.premium;

            return {
                leg,
                type,
                action,
                side,
                executionDate,
                quantity,
                multiplier,
                premium
            };
        });

        // Find ALL stock legs (not just the first one)
        const stockLegs = normalizedLegs.filter(item => item.type === 'STOCK' && item.action === 'BUY' && item.side === 'OPEN');
        const stockLegInfo = stockLegs[0]; // Keep first for compatibility with strike/date logic

        const stockDate = stockLegInfo?.executionDate || null;

        // Shares and their average price. Older files keep the price of assigned shares in `strike`;
        // `premium` comes first, or a covered call's strike would be read as the share price.
        const priceOf = (item: typeof normalizedLegs[number]): number => item.premium || Number(item.leg.strike) || 0;
        const boughtShares = stockLegs.reduce((sum, item) => sum + item.quantity * item.multiplier, 0);
        const pricedLegs = stockLegs.filter(item => priceOf(item) > 0);
        const pricedShares = pricedLegs.reduce((sum, item) => sum + item.quantity * item.multiplier, 0);
        const optionLeg = normalizedLegs.find(item => ['CALL', 'PUT'].includes(item.type) && item.quantity > 0);

        let shares = boughtShares || (optionLeg ? optionLeg.quantity * optionLeg.multiplier : 100);
        let assignmentStrike = pricedShares > 0
            ? pricedLegs.reduce((sum, item) => sum + priceOf(item) * item.quantity * item.multiplier, 0) / pricedShares
            : Number(trade.strikePrice) || 0;

        const premiumHistory: Array<{ date: string; amount: DollarAmount; label: string; category: string }> = [];
        const addPremiumEvent = (item: typeof normalizedLegs[number], amount: number, category: string): void => {
            const date = item.leg.executionDate;
            const type = item.type === 'CALL' ? 'Call' : 'Put';
            const label = `${this.formatDate(date)} · ${item.action === 'SELL' ? 'Sell' : 'Buy'} ${type} to ${item.side === 'OPEN' ? 'Open' : 'Close'}`;
            premiumHistory.push({ date, amount, label, category });
        };

        // Undated fills first. Dates are 'YYYY-MM-DD', so they sort as text.
        const chronologicalLegs = [...normalizedLegs].sort((a, b) => a.leg.executionDate < b.leg.executionDate ? -1 : a.leg.executionDate > b.leg.executionDate ? 1 : 0);

        let initialPutPremiumTotal = 0;
        let callPremiumNet = 0;
        let coveredCallSellCount = 0;
        let longCallCost = 0;
        let shortCallNet = 0;
        let pmccShortStrike = 0;
        let pmccSellCount = 0;

        const pmccLongCallLegs = positionType === 'pmcc'
            ? chronologicalLegs.filter(item => item.type === 'CALL' && item.action === 'BUY' && item.side === 'OPEN')
            : [];
        const longCallLegIds = new Set(pmccLongCallLegs.map(item => item.leg.id));
        // The one that runs longest, the first bought among equals.
        const primaryLongCall = [...pmccLongCallLegs].sort((a, b) => b.leg.expirationDate.localeCompare(a.leg.expirationDate))[0];
        const assignmentDateValue = (positionType === 'pmcc' ? primaryLongCall : stockLegInfo)?.leg.executionDate || trade.closedDate || null;

        chronologicalLegs.forEach(item => {
            if (!['PUT', 'CALL'].includes(item.type)) {
                return;
            }

            const cashFlow = this.calculateLegCashFlow(item.leg);
            if (cashFlow === 0) {
                return;
            }

            if (positionType === 'pmcc') {
                if (item.type !== 'CALL') return;
                if (longCallLegIds.has(item.leg.id)) {
                    longCallCost += Math.abs(cashFlow);
                    addPremiumEvent(item, cashFlow, 'LONG_CALL');
                    return;
                }
                shortCallNet += cashFlow;
                addPremiumEvent(item, cashFlow, 'CALL');
                if (item.action === 'SELL' && item.side === 'OPEN') {
                    pmccSellCount += item.quantity;
                    pmccShortStrike = Number(item.leg.strike);
                }
                return;
            }

            const occursBeforeOrOnAssignment = stockDate
                ? (!item.executionDate || item.executionDate <= stockDate)
                : true;

            const occursAfterAssignment = stockDate
                ? (!item.executionDate || item.executionDate >= stockDate)
                : true;

            if (item.type === 'PUT' && occursBeforeOrOnAssignment) {
                initialPutPremiumTotal += cashFlow;
                addPremiumEvent(item, cashFlow, 'PUT');
                return;
            }

            if (item.type === 'CALL' && occursAfterAssignment) {
                callPremiumNet += cashFlow;
                addPremiumEvent(item, cashFlow, 'CALL');

                if (item.action === 'SELL' && item.side === 'OPEN') coveredCallSellCount += item.quantity;
            }
        });

        if (pmccShortStrike && !stockLegInfo) assignmentStrike = pmccShortStrike;

        // What was paid for the shares (or a PMCC's long calls), and that less the premium collected.
        const totalPremiumCollected: DollarAmount = positionType === 'pmcc' ? shortCallNet : initialPutPremiumTotal + callPremiumNet;
        let assignmentCostBasis: DollarAmount = positionType === 'pmcc' ? longCallCost : assignmentStrike * shares;
        let effectiveCostBasis: DollarAmount = assignmentCostBasis > 0 ? assignmentCostBasis - totalPremiumCollected - dividendTotalOf(trade) : 0;
        let costBasisPerShare: DollarAmount = effectiveCostBasis / shares;

        // While the position is open, the table shows what is left of it at its remaining cost.
        const held = this.isClosedStatus(trade.status) ? null : this.computeWheelEffectiveCostBasis(trade);
        if (held && held.shares > 0) {
            shares = held.shares;
            assignmentCostBasis = held.assignmentCostBasis;
            effectiveCostBasis = held.effectiveCostBasis;
            costBasisPerShare = effectiveCostBasis / shares;
        }

        // Calculate coverage: how many shares are covered by active short calls
        const shortCallInfo = this.getNetOpenShortCalls(trade.legs);
        const activeShortCalls = shortCallInfo.contracts;

        // Standard contract = 100 shares per contract
        const multiplier = 100;
        const coveredShares = activeShortCalls * multiplier;
        const uncoveredShares = Math.max(0, roundShares(shares - coveredShares));

        // Coverage status: 'full', 'partial', 'none'
        let coverageStatus: 'full' | 'partial' | 'none' = 'none';
        if (coveredShares >= shares) {
            coverageStatus = 'full';
        } else if (coveredShares > 0 && coveredShares < shares) {
            coverageStatus = 'partial';
        }

        return {
            trade,
            positionType,
            strike: assignmentStrike,
            initialPutPremium: initialPutPremiumTotal,
            callPremium: positionType === 'pmcc' ? shortCallNet : callPremiumNet,
            longCallCost: positionType === 'pmcc' ? longCallCost : 0,
            premiumCollected: totalPremiumCollected,
            premiumHistory,
            coveredCallCount: positionType === 'pmcc' ? pmccSellCount : coveredCallSellCount,
            costBasisPerShare,
            effectiveCostBasis,
            shares,
            assignmentCostBasis,
            assignmentDate: assignmentDateValue,
            // Coverage tracking
            activeShortCalls,
            activeShortCallDetails: shortCallInfo.details,
            coveredShares,
            uncoveredShares,
            coverageStatus
        };
    })
        .filter(Boolean);

    const totalAssignments = assignments.filter(assignment => !this.isClosedStatus(assignment!.trade.status)).length;

    const totalPremiumCollectedNet = assignments.reduce((sum, assignment) => sum + assignment!.premiumCollected, 0);
    const totalCoveredCalls = assignments.reduce((sum, assignment) => sum + assignment!.coveredCallCount, 0);

    return {
        totalAssignments,
        totalPremiumCollected: totalPremiumCollectedNet,
        totalCoveredCalls,
        assignments
    };
}
