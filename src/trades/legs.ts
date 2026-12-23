// Reading one leg: order type, action, side, type, multiplier and cash flow.

import type { NormalizedLeg } from '@types-gl/leg'
import { NormalizedLegInputSchema } from '@core/schema'

/** What these functions use from the app. */
interface LegsContext {
    // Leg order / action helpers (self-referential)
    normalizeLegOrderType(orderType: unknown): string
    mapOrderTypeToActionSide(orderType: string): { action: string; side: string }
    getLegOrderDescriptor(leg: Record<string, unknown>): { action: string; side: string }
    getLegAction(leg: Record<string, unknown>): string
    getLegSide(leg: Record<string, unknown>): string
    deriveOrderTypeFromActionSide(action: unknown, side: unknown): string
    normalizeLegAction(action: unknown): string
    normalizeLegSide(side: unknown): string
    normalizeLegType(type: unknown): string
    getLegMultiplier(leg: Record<string, unknown>): number
    normalizeLeg(leg: Record<string, unknown>, index?: number): NormalizedLeg
    getNormalizedLegOrderType(leg: Record<string, unknown>): string
    getPrimaryLeg(trade: Record<string, unknown>): Record<string, unknown> | null
    deriveTradeTypeFromLeg(leg: Record<string, unknown> | null): string
    getDefaultMultiplierForLegType(type: string, underlyingType?: string): number
}

function isProvided(value: unknown): boolean {
    return value !== undefined && value !== null && value !== '';
}

function assertPositiveMultiplier(value: unknown, context: string): number {
    const multiplier = Number(value);
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
        throw new Error(`Invalid ${context} multiplier: ${String(value)}`);
    }
    return multiplier;
}

export function normalizeLegOrderType(orderType: unknown): string {
    const value = ((orderType as string) || '').toString().trim().toUpperCase();
    if (['BTO', 'STO', 'BTC', 'STC'].includes(value)) {
        return value;
    }
    const normalized = value
        .replace('BUY TO OPEN', 'BTO')
        .replace('SELL TO OPEN', 'STO')
        .replace('BUY TO CLOSE', 'BTC')
        .replace('SELL TO CLOSE', 'STC');
    if (['BTO', 'STO', 'BTC', 'STC'].includes(normalized)) {
        return normalized;
    }
    if (value.startsWith('B')) {
        return value.includes('C') ? 'BTC' : 'BTO';
    }
    if (value.startsWith('S')) {
        return value.includes('C') ? 'STC' : 'STO';
    }
    return 'BTO';
}

export function mapOrderTypeToActionSide(
    this: LegsContext,
    orderType: unknown
): { action: string; side: string } {
    const order = this.normalizeLegOrderType(orderType);
    return { action: order.startsWith('S') ? 'SELL' : 'BUY', side: order.endsWith('C') ? 'CLOSE' : 'OPEN' };
}

export function getLegOrderDescriptor(
    this: LegsContext,
    leg: Record<string, unknown> = {}
): { action: string; side: string } {
    return this.mapOrderTypeToActionSide(this.getNormalizedLegOrderType(leg));
}

export function getLegAction(
    this: LegsContext,
    leg: Record<string, unknown> = {}
): string {
    return this.getLegOrderDescriptor(leg).action;
}

export function getLegSide(
    this: LegsContext,
    leg: Record<string, unknown> = {}
): string {
    return this.getLegOrderDescriptor(leg).side;
}

/** A roll keeps the direction of what it opens. */
export function deriveOrderTypeFromActionSide(
    this: LegsContext,
    action: unknown,
    side: unknown
): string {
    const sells = this.normalizeLegAction(action) === 'SELL';
    if (this.normalizeLegSide(side) === 'CLOSE') return sells ? 'STC' : 'BTC';
    return sells ? 'STO' : 'BTO';
}

export function normalizeLegAction(action: unknown): string {
    const value = ((action as string) || '').toString().trim().toUpperCase();
    if (['SELL', 'SHORT', 'STO', 'STC'].includes(value)) {
        return 'SELL';
    }
    return 'BUY';
}

export function normalizeLegSide(side: unknown): string {
    const value = ((side as string) || '').toString().trim().toUpperCase();
    if (value.startsWith('ROL')) return 'ROLL';
    if (value.startsWith('CLOS') || ['BTC', 'STC'].includes(value)) return 'CLOSE';
    return 'OPEN';
}

export function normalizeLegType(type: unknown): string {
    const value = ((type as string) || '').toString().trim().toUpperCase();
    if (['CALL', 'PUT', 'STOCK', 'CASH', 'FUTURE', 'ETF'].includes(value)) {
        return value;
    }
    if (value === 'SHARES') return 'STOCK';
    return value || 'UNKNOWN';
}

export function getLegMultiplier(
    this: LegsContext,
    leg: Record<string, unknown>
): number {
    if (isProvided(leg?.multiplier)) {
        return assertPositiveMultiplier(leg.multiplier, 'leg');
    }
    const type = this.normalizeLegType(leg?.type);
    if (type === 'STOCK' || type === 'CASH') {
        return 1;
    }
    // getDefaultMultiplierForLegType always returns 100 for option legs regardless of underlyingType
    return this.getDefaultMultiplierForLegType(type);
}

export function normalizeLeg(
    this: LegsContext,
    leg: Record<string, unknown>,
    index = 0
): NormalizedLeg {
    const parsedLeg = NormalizedLegInputSchema.parse(leg || {});
    const normalizedQuantity = parsedLeg.quantity ?? 0;

    const externalIdValue = parsedLeg.externalId;
    const importGroupIdValue = parsedLeg.importGroupId;
    const importSourceValue = parsedLeg.importSource;

    return {
        id: parsedLeg.id || `LEG-${Date.now()}-${index}`,
        orderType: this.getNormalizedLegOrderType({ ...parsedLeg, isAssignment: leg.isAssignment }) as NormalizedLeg['orderType'],
        type: this.normalizeLegType(parsedLeg.type) as NormalizedLeg['type'],
        quantity: normalizedQuantity,
        multiplier: this.getLegMultiplier(leg),
        executionDate: parsedLeg.executionDate,
        expirationDate: parsedLeg.expirationDate,
        strike: parsedLeg.strike ?? null,
        premium: parsedLeg.premium ?? 0,
        fees: parsedLeg.fees ?? 0,
        underlyingPrice: parsedLeg.underlyingPrice ?? null,
        externalId: externalIdValue ?? null,
        importGroupId: importGroupIdValue ?? null,
        importSource: importSourceValue ?? null,
        schwabSymbol: parsedLeg.schwabSymbol ?? null,
        // Kept only when present: assignment evidence, fill time and the price marks.
        ...(leg.isAssignment === true ? { isAssignment: true } : {}),
        ...(typeof leg.executionTimestamp === 'string' && leg.executionTimestamp ? { executionTimestamp: leg.executionTimestamp } : {}),
        ...(typeof leg.brokerTimeZone === 'string' && leg.brokerTimeZone ? { brokerTimeZone: leg.brokerTimeZone } : {}),
        ...(leg.priceInferred === true ? { priceInferred: true, priceAssumed: leg.priceAssumed === true } : {})
    };
}

export function calculateLegCashFlow(
    this: LegsContext,
    leg: Record<string, unknown>
): number {
    if (!leg) return 0;
    const quantity = Math.abs(Number(leg.quantity) || 0);
    if (!quantity) return -(Number(leg.fees) || 0);
    const multiplier = this.getLegMultiplier(leg);
    // The action carries the sign; a negative price (legacy file or import) must not flip a sale into a debit.
    let premium = Math.abs(Number(leg.premium) || 0);
    const legType = this.normalizeLegType(leg.type);
    if (legType === 'STOCK' && premium === 0) {
        premium = Number(leg.strike) || 0;
    }
    const fees = Number(leg.fees) || 0;
    const direction = this.getLegAction(leg) === 'SELL' ? 1 : -1;
    return direction * premium * multiplier * quantity - fees;
}

export function buildLegLifecycleKey(
    this: LegsContext,
    leg: Record<string, unknown> = {}
): string {
    const type = this.normalizeLegType(leg.type);
    const strikeValue = Number(leg.strike);
    const strike = Number.isFinite(strikeValue) ? strikeValue.toFixed(4) : 'NA';
    const expiration = ((leg.expirationDate as string) || '').toString();
    const multiplier = this.getLegMultiplier(leg) || 1;
    return `${type}|${strike}|${expiration}|${multiplier}`;
}

/**
 * BTO, STO, BTC or STC: from the order type, or from action and side in older files. Only a
 * short option is ever assigned, so an assigned call saved as a sale for $0, as earlier
 * imports did, is the end of the short call.
 */
export function getNormalizedLegOrderType(
    this: LegsContext,
    leg: Record<string, unknown> = {}
): string {
    const orderType = this.normalizeLegOrderType(
        leg.orderType || leg.tradeType || leg.order || this.deriveOrderTypeFromActionSide(leg.action, leg.side)
    );
    const isAssignedCall = leg.isAssignment === true && orderType === 'STC'
        && this.normalizeLegType(leg.type) === 'CALL' && !Number(leg.premium);
    return isAssignedCall ? 'BTC' : orderType;
}

export function getPrimaryLeg(
    this: LegsContext,
    trade: Record<string, unknown> = {}
): Record<string, unknown> | null {
    if (trade.primaryLeg && (trade.primaryLeg as Record<string, unknown>).id) {
        return this.normalizeLeg(trade.primaryLeg as Record<string, unknown>) as unknown as Record<string, unknown>;
    }
    if (Array.isArray(trade.legs) && trade.legs.length > 0) {
        const candidates = (trade.legs as Record<string, unknown>[]).map((leg, index) => this.normalizeLeg(leg, index));
        const firstOpen = candidates.find(leg => this.getLegSide(leg as unknown as Record<string, unknown>) === 'OPEN') || candidates[0];
        return firstOpen as unknown as Record<string, unknown>;
    }
    return null;
}

export function deriveTradeTypeFromLeg(
    this: LegsContext,
    leg: Record<string, unknown> | null
): string {
    return leg ? this.getNormalizedLegOrderType(leg) : 'BTO';
}

export function deriveTradeDirectionFromLeg(
    this: LegsContext,
    leg: Record<string, unknown> | null
): string {
    return leg && this.getLegAction(leg) === 'SELL' ? 'short' : 'long';
}

export function getTradeType(
    this: LegsContext,
    trade: Record<string, unknown>
): string {
    const primaryLeg = this.getPrimaryLeg(trade);
    return this.deriveTradeTypeFromLeg(primaryLeg);
}
