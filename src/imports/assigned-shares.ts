// Finds the share purchases of a broker file that come from an assigned put. The file has one row
// for the assigned option and another for the shares, and nothing that links the two.

import type { ImportTransaction } from '@types-gl'

/** The shares arrive on the day of the assignment or shortly after, also over a long weekend. */
const MAX_DAYS_APART = 7
const DAY = 86_400_000
/** Brokers write fractions of a share with up to six digits. */
const EPSILON = 1e-6

const daysApart = (a: ImportTransaction, b: ImportTransaction): number =>
    Math.abs(Date.parse(a.tradeDate) - Date.parse(b.tradeDate)) / DAY

/** Marks purchases at the strike whose quantities add up to exactly the shares of the assignment. */
export function markAssignedShares(transactions: ImportTransaction[]): void {
    const assignments = new Map<string, { option: ImportTransaction; shares: number }>()
    transactions
        .filter((tx) => tx.isAssignment && tx.optionType === 'PUT')
        .forEach((option) => {
            const key = [option.ticker, option.strike, option.tradeDate].join('|')
            const shares = (assignments.get(key)?.shares ?? 0) + option.quantity * option.multiplier
            assignments.set(key, { option, shares })
        })

    const used = new Set<ImportTransaction>()
    assignments.forEach(({ option, shares }) => {
        const purchases = transactions
            .filter((tx) => tx.category === 'STOCK' && tx.orderType === 'BTO' && !used.has(tx)
                && tx.ticker === option.ticker
                && (!tx.price || !option.strike || Math.abs(tx.price - option.strike) < 0.01)
                && daysApart(tx, option) <= MAX_DAYS_APART)
            // Rows that name the assignment themselves come first, then the nearest day and the largest order.
            .sort((a, b) => Number(Boolean(b.isAssignment)) - Number(Boolean(a.isAssignment))
                || daysApart(a, option) - daysApart(b, option)
                || b.quantity - a.quantity)

        let missing = shares
        const found = purchases.filter((tx) => {
            if (tx.quantity > missing + EPSILON) return false
            missing -= tx.quantity
            return true
        })
        if (missing > EPSILON) return
        found.forEach((tx) => {
            used.add(tx)
            tx.isAssignment = true
            tx.memo = tx.memo || 'Shares from put assignment'
        })
    })
}
