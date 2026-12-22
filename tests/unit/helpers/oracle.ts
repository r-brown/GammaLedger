// Independent answers for the tests. Must never import from src/.

interface OracleLeg {
    orderType: string | null
    type: string
    strike: number | null
    quantity: number
    multiplier: number
    premium: number
    fees: number
}

const signOf = (leg: OracleLeg) => (leg.orderType?.startsWith('B') ? 1 : -1)

/** Profit of holding every leg to one common expiration with the shares at `price`. */
export function profitAt(legs: OracleLeg[], price: number): number {
    let total = 0
    for (const leg of legs) {
        let value = price
        if (leg.type === 'CALL') value = Math.max(0, price - Number(leg.strike))
        if (leg.type === 'PUT') value = Math.max(0, Number(leg.strike) - price)
        total += signOf(leg) * leg.quantity * leg.multiplier * (value - leg.premium) - leg.fees
    }
    return total
}

/** Largest loss found by trying share prices one by one. */
export function bruteForceMaxLoss(legs: OracleLeg[]): number | 'unlimited' {
    const strikes = legs.filter(leg => leg.type !== 'STOCK').map(leg => Number(leg.strike))
    const top = 3 * Math.max(10, ...strikes)
    if (profitAt(legs, top + 1) < profitAt(legs, top) - 1e-6) return 'unlimited'
    let worst = Math.min(...strikes.map(strike => profitAt(legs, strike)), profitAt(legs, 0))
    for (let price = 0; price <= top; price += 0.5) worst = Math.min(worst, profitAt(legs, price))
    return Math.max(0, -worst)
}
