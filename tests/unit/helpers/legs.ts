import type { NormalizedLeg } from '@types-gl/leg'

export type Order = 'BTO' | 'STO' | 'BTC' | 'STC'
export type Kind = 'CALL' | 'PUT' | 'STOCK'

export const EXPIRATION = '2027-02-19'
export const OPENED = '2026-12-01'

let sequence = 0

/** One fill. Options default to multiplier 100, shares to 1; for shares `price` is per share. */
export function leg(
    orderType: Order,
    type: Kind,
    strike: number | null,
    price: number,
    quantity = 1,
    expirationDate = EXPIRATION,
    executionDate = OPENED,
    extra: Partial<NormalizedLeg> = {}
): NormalizedLeg {
    const isStock = type === 'STOCK'
    sequence += 1
    return {
        id: `L${sequence}`,
        orderType,
        type,
        quantity,
        multiplier: isStock ? 1 : 100,
        executionDate,
        expirationDate: isStock ? '' : expirationDate,
        strike: isStock ? null : strike,
        premium: price,
        fees: 0,
        underlyingPrice: null,
        externalId: null,
        importGroupId: null,
        importSource: null,
        schwabSymbol: null,
        ...extra
    }
}

export const shares = (orderType: 'BTO' | 'STC', price: number, quantity: number, executionDate = OPENED, extra: Partial<NormalizedLeg> = {}) =>
    leg(orderType, 'STOCK', null, price, quantity, '', executionDate, extra)

export function trade(strategy: string, legs: NormalizedLeg[], extra: Record<string, unknown> = {}): Record<string, unknown> {
    sequence += 1
    return { id: `T${sequence}`, ticker: 'TST', strategy, legs, ...extra }
}
