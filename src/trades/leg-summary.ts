// What the legs of a trade add up to, and which contracts are still open.

import type { OpenLot } from '@calculations/lots'
import type { NormalizedLeg } from '@types-gl/leg'
import type { LegSummary } from '@types-gl/leg-summary'
import { isPastExpiryCutoff } from '@utils/dates'

interface LegSummaryContext {
    getLegAction(leg: Record<string, unknown>): string
    getLegSide(leg: Record<string, unknown>): string
    normalizeLegSide(side: unknown): string
    getLegMultiplier(leg: Record<string, unknown>): number
    normalizeLeg(leg: Record<string, unknown>, index?: number): NormalizedLeg
    calculateLegCashFlow(leg: Record<string, unknown>): number
    buildLegLifecycleKey(leg: Record<string, unknown>): string
    computeMaxRiskUsingFormula(trade: Record<string, unknown>, summary: LegSummary): number
    summarizeLegRealization(trade: Record<string, unknown> | null | undefined): { realizedStock: number; hasOpenGroups: boolean; openLots: OpenLot[] }
    // Properties
    currentDate: Date
}

interface VerticalSpreadInfo {
    width: number
    multiplier: number
    contracts: number
}

interface OpenOptionGroupEntry {
    leg: NormalizedLeg
    action: string
    side: string
}

export function summarizeLegs(
    this: LegSummaryContext,
    legs: unknown[] = []
): LegSummary {
    const summary: LegSummary = {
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

    if (!Array.isArray(legs) || legs.length === 0) {
        return summary;
    }

    const normalizedLegs = (legs as Record<string, unknown>[]).map((leg, index) => this.normalizeLeg(leg, index));
    summary.legs = normalizedLegs;
    summary.legsCount = normalizedLegs.length;
    const openOptionGroups = new Map<string, OpenOptionGroupEntry[]>();
    const now = this.currentDate;
    const shortCallPositions = new Map<string, number>();
    const openBaseContractsByKey = new Map<string, number>();

    normalizedLegs.forEach((leg, index) => {
        const originalLeg = legs[index] as Record<string, unknown> | null;
        const action = this.getLegAction(leg as unknown as Record<string, unknown>);
        const side = this.normalizeLegSide(originalLeg?.side) === 'ROLL' ? 'ROLL' : this.getLegSide(leg as unknown as Record<string, unknown>);
        const cashFlow = this.calculateLegCashFlow(leg as unknown as Record<string, unknown>);
        summary.cashFlow += cashFlow;
        summary.totalFees += leg.fees;

        const quantity = Math.abs(leg.quantity);
        if (quantity) {
            if (side === 'OPEN') {
                summary.openLegs += 1;
                summary.openContracts += quantity;
                summary.openCashFlow += cashFlow;

                const multiplier = this.getLegMultiplier(leg as unknown as Record<string, unknown>);
                const grossPremium = Math.abs(leg.premium) * multiplier * quantity;
                if (action === 'SELL') {
                    summary.openCreditGross += grossPremium;
                } else {
                    summary.openDebitGross += grossPremium;
                }
                summary.openFees += leg.fees;
                const openLifecycleKey = this.buildLegLifecycleKey(leg as unknown as Record<string, unknown>);
                openBaseContractsByKey.set(openLifecycleKey, (openBaseContractsByKey.get(openLifecycleKey) || 0) + quantity);

                if (['CALL', 'PUT'].includes(leg.type) && Number.isFinite(Number(leg.strike))) {
                    const key = `${leg.type}|${leg.expirationDate || ''}`;
                    if (!openOptionGroups.has(key)) openOptionGroups.set(key, []);
                    openOptionGroups.get(key)!.push({ leg, action, side });
                }
            } else if (side === 'CLOSE') {
                summary.closeLegs += 1;
                summary.closeContracts += quantity;
                summary.closeCashFlow += cashFlow;
            } else if (side === 'ROLL') {
                summary.rollLegs += 1;
            }
        }

        if (action === 'BUY') {
            summary.totalDebit += Math.abs(cashFlow + leg.fees);
        } else {
            summary.totalCredit += Math.abs(cashFlow + leg.fees);
        }

        if (leg.executionDate) {
            const exec = new Date(leg.executionDate);
            if (!Number.isNaN(exec.getTime())) {
                if (!summary.openedDate || exec < summary.openedDate) summary.openedDate = exec;
                if (!summary.closedDate || exec > summary.closedDate) summary.closedDate = exec;
            }
        }

        if (leg.expirationDate) {
            const exp = new Date(leg.expirationDate);
            if (!Number.isNaN(exp.getTime())) {
                if (!summary.earliestExpiration || exp < summary.earliestExpiration) summary.earliestExpiration = exp;
                if (!summary.latestExpiration || exp > summary.latestExpiration) summary.latestExpiration = exp;

                if (action === 'SELL' && leg.type === 'CALL') {
                    const key = `${leg.strike}|${leg.expirationDate}`;
                    const qty = Math.abs(leg.quantity);
                    if (side === 'OPEN') {
                        shortCallPositions.set(key, (shortCallPositions.get(key) || 0) + qty);
                    } else if (side === 'CLOSE') {
                        shortCallPositions.set(key, (shortCallPositions.get(key) || 0) - qty);
                    }
                } else if (action === 'BUY' && leg.type === 'CALL' && side === 'CLOSE') {
                    const key = `${leg.strike}|${leg.expirationDate}`;
                    const qty = Math.abs(leg.quantity);
                    shortCallPositions.set(key, (shortCallPositions.get(key) || 0) - qty);
                }
            }
        }

        if (!summary.primaryLeg && side !== 'CLOSE') summary.primaryLeg = leg;
    });

    if (!summary.primaryLeg) summary.primaryLeg = normalizedLegs[0];

    shortCallPositions.forEach((netQuantity, key) => {
        if (netQuantity <= 0) return;
        const [, expirationStr] = key.split('|');
        const exp = expirationStr ? new Date(expirationStr) : null;
        if (!exp || Number.isNaN(exp.getTime())) return;
        if (!summary.nearestShortCallExpiration || exp < summary.nearestShortCallExpiration) {
            summary.nearestShortCallExpiration = exp;
        }
        if (!isPastExpiryCutoff(exp, now)) {
            if (!summary.nextShortCallExpiration || exp < summary.nextShortCallExpiration) {
                summary.nextShortCallExpiration = exp;
            }
        }
    });

    openBaseContractsByKey.forEach((qty) => {
        if (qty > summary.openBaseContracts) summary.openBaseContracts = qty;
    });

    const netPositionMap = new Map<string, { openQty: number; closeQty: number; openLegs: NormalizedLeg[] }>();
    normalizedLegs.forEach((leg) => {
        const type = (leg.type || '').toUpperCase();
        if (!['CALL', 'PUT'].includes(type)) return;
        const quantity = Math.abs(leg.quantity);
        if (!quantity) return;
        const key = this.buildLegLifecycleKey(leg as unknown as Record<string, unknown>);
        const side = this.getLegSide(leg as unknown as Record<string, unknown>);
        if (!netPositionMap.has(key)) netPositionMap.set(key, { openQty: 0, closeQty: 0, openLegs: [] });
        const entry = netPositionMap.get(key)!;
        if (side === 'OPEN') { entry.openQty += quantity; entry.openLegs.push(leg); }
        else if (side === 'CLOSE') { entry.closeQty += quantity; }
    });

    const activeOpenLegs: NormalizedLeg[] = [];
    let hasClosedOutOpenLegs = false;
    netPositionMap.forEach((entry) => {
        const net = entry.openQty - entry.closeQty;
        if (net <= 0) {
            if (entry.openQty > 0 && entry.closeQty > 0) hasClosedOutOpenLegs = true;
            return;
        }
        if (entry.closeQty > 0) hasClosedOutOpenLegs = true;
        let remaining = net;
        const reversedLegs = [...entry.openLegs].reverse();
        for (const leg of reversedLegs) {
            if (remaining <= 0) break;
            const legQty = Math.abs(leg.quantity);
            const activeQty = Math.min(legQty, remaining);
            if (activeQty > 0) {
                activeOpenLegs.push({ ...leg, quantity: activeQty });
                remaining -= activeQty;
            }
        }
    });

    summary.activeOpenLegs = activeOpenLegs;
    summary.hasClosedOutOpenLegs = hasClosedOutOpenLegs;

    if (hasClosedOutOpenLegs && activeOpenLegs.length > 0) {
        const activeOptionGroups = new Map<string, OpenOptionGroupEntry[]>();
        let activeBaseContracts = 0;
        let activeCreditGross = 0;
        let activeDebitGross = 0;
        let activeFees = 0;
        let activeOpenCashFlow = 0;

        activeOpenLegs.forEach((leg) => {
            const action = this.getLegAction(leg as unknown as Record<string, unknown>);
            const quantity = Math.abs(leg.quantity);
            const multiplier = this.getLegMultiplier(leg as unknown as Record<string, unknown>);
            const premium = leg.premium;
            const fees = leg.fees;
            const cashFlow = this.calculateLegCashFlow(leg as unknown as Record<string, unknown>);
            activeOpenCashFlow += cashFlow;
            activeFees += fees;
            const grossPremium = Math.abs(premium) * multiplier * quantity;
            if (action === 'SELL') activeCreditGross += grossPremium;
            else activeDebitGross += grossPremium;
            if (['CALL', 'PUT'].includes(leg.type) && Number.isFinite(Number(leg.strike))) {
                const key = `${leg.type}|${leg.expirationDate || ''}`;
                if (!activeOptionGroups.has(key)) activeOptionGroups.set(key, []);
                activeOptionGroups.get(key)!.push({ leg, action, side: 'OPEN' });
            }
        });

        const activeStrikeQty = new Map<string, number>();
        activeOpenLegs.forEach((leg) => {
            const quantity = Math.abs(leg.quantity);
            if (!quantity) return;
            const key = this.buildLegLifecycleKey(leg as unknown as Record<string, unknown>);
            activeStrikeQty.set(key, (activeStrikeQty.get(key) || 0) + quantity);
        });
        activeStrikeQty.forEach((qty) => {
            if (qty > activeBaseContracts) activeBaseContracts = qty;
        });

        summary.openBaseContracts = activeBaseContracts;
        summary.openCreditGross = activeCreditGross;
        summary.openDebitGross = activeDebitGross;
        summary.openFees = activeFees;
        summary.openCashFlow = activeOpenCashFlow;

        const activePrimaryLeg = activeOpenLegs.find(
            leg => this.getLegAction(leg as unknown as Record<string, unknown>) === 'SELL' && Number.isFinite(Number(leg.strike))
        );
        if (activePrimaryLeg) summary.primaryLeg = activePrimaryLeg;
        else summary.primaryLeg = activeOpenLegs[0];

        openOptionGroups.clear();
        activeOptionGroups.forEach((value, key) => openOptionGroups.set(key, value));
    }

    let verticalSpreadInfo: VerticalSpreadInfo | null = null;
    for (const legsGroup of openOptionGroups.values()) {
        if (!Array.isArray(legsGroup) || legsGroup.length < 2) continue;
        const hasBuy = legsGroup.some(({ action }) => action === 'BUY');
        const hasSell = legsGroup.some(({ action }) => action === 'SELL');
        if (!hasBuy || !hasSell) continue;
        const strikes = legsGroup.map(({ leg }) => Number(leg.strike));
        const spreadWidth = Math.abs(Math.max(...strikes) - Math.min(...strikes));
        if (!(spreadWidth > 0)) continue;
        const multiplier = this.getLegMultiplier(legsGroup[0]?.leg as unknown as Record<string, unknown>);
        const buyQty = legsGroup.filter(({ action }) => action === 'BUY').reduce((sum, { leg }) => sum + Math.abs(leg.quantity), 0);
        const sellQty = legsGroup.filter(({ action }) => action === 'SELL').reduce((sum, { leg }) => sum + Math.abs(leg.quantity), 0);
        const contracts = Math.min(buyQty, sellQty);
        verticalSpreadInfo = { width: spreadWidth, multiplier, contracts };
        break;
    }
    summary.verticalSpread = verticalSpreadInfo;

    const primaryMultiplier = this.getLegMultiplier(summary.primaryLeg as unknown as Record<string, unknown>);
    const contractsForEntryRaw = summary.openContracts || Math.abs(summary.primaryLeg.quantity);
    const fallbackContracts = contractsForEntryRaw || 1;
    const effectiveContractsForEntry = verticalSpreadInfo?.contracts || summary.openBaseContracts || fallbackContracts;
    const contractsForExit = summary.closeContracts || 0;

    summary.entryPrice = Math.abs(summary.openCashFlow) / (effectiveContractsForEntry * primaryMultiplier);

    if (contractsForExit > 0) {
        summary.exitPrice = Math.abs(summary.closeCashFlow) / (contractsForExit * primaryMultiplier);
    }

    summary.capitalAtRisk = this.computeMaxRiskUsingFormula({ legs: normalizedLegs } as unknown as Record<string, unknown>, summary);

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
