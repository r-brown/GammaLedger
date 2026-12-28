// Dividends a trade received, or paid when its shares were sold short. They are kept in a list of
// their own: a dividend opens and closes nothing, so it must not look like a leg.

import type { Dividend } from '@types-gl/trade'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const cents = (value: number): number => Math.round(value * 100) / 100

function toDividend(entry: unknown): Dividend | null {
    if (!isRecord(entry)) return null
    const amount = Number(entry.amount)
    if (!Number.isFinite(amount) || amount === 0) return null
    const date = String(entry.date ?? '').slice(0, 10)
    const note = String(entry.note ?? '').trim()
    return { date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '', amount, ...(note ? { note } : {}) }
}

/** The dividends of a trade, oldest first. Entries without an amount are left out. */
export function dividendsOf(trade: unknown): Dividend[] {
    if (!isRecord(trade) || !Array.isArray(trade.dividends)) return []
    return trade.dividends.map(toDividend)
        .filter((entry): entry is Dividend => entry !== null)
        .sort((a, b) => a.date.localeCompare(b.date))
}

export const sumDividends = (dividends: Dividend[]): number => cents(dividends.reduce((sum, { amount }) => sum + amount, 0))

/** All dividends of a trade in dollars. Withheld tax and dividends on short shares are negative. */
export const dividendTotalOf = (trade: unknown): number => sumDividends(dividendsOf(trade))
