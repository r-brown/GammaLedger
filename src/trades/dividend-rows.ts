// What the dividend screens show: the entries of a date grouped into payments, the shares a
// payment was made on and what a share has cost. Nothing here is stored.

import type { Dividend } from '@types-gl/trade'
import { dividendsOf } from './dividends'
import { roundShares } from './wheel'

/** One payment: what was paid and the tax held back from it. At least one of the two is there. */
export interface DividendPayment { date: string; gross?: Dividend; tax?: Dividend }

/** The values of one form row, as text. `tax` is written without a minus. */
export interface DividendRow { date: string; gross: string; tax: string; note: string }

export interface HeldBasis { exactHeldShares: number; longCallCost: number; assignmentCostBasis: number; effectiveCostBasis: number }

/** Per share: `paid - premium - dividends = effective`. */
export interface CostPerShare { paid: number; premium: number; dividends: number; effective: number }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const cents = (value: number): number => Math.round(value * 100) / 100

/** Which way an order moves the number of shares held. */
const SHARE_CHANGE: Record<string, number> = { BTO: 1, BTC: 1, STC: -1, STO: -1 }

/** The shares held at the end of a day. Shares sold short count negative. */
export function sharesOn(legs: unknown, date: string): number {
    if (!Array.isArray(legs)) return 0
    return roundShares(legs.filter(isRecord)
        .filter(leg => String(leg.type).toUpperCase() === 'STOCK' && leg.executionDate && String(leg.executionDate).slice(0, 10) <= date)
        .reduce((sum, leg) => sum + (SHARE_CHANGE[String(leg.orderType).toUpperCase()] ?? 0)
            * Math.abs(Number(leg.quantity) || 0) * (Number(leg.multiplier) || 1), 0))
}

/**
 * Whether the shares of a day are short, or the last ones held before it were. A dividend is owed
 * from its ex-date, so it is often paid after the shares are bought back.
 */
function isShortPayment(legs: unknown, date: string): boolean {
    if (!Array.isArray(legs)) return false
    const days = legs.filter(isRecord).map(leg => String(leg.executionDate ?? '').slice(0, 10)).filter(day => day && day <= date)
    const lastHeld = days.sort().reverse().map(day => sharesOn(legs, day)).find(shares => shares !== 0)
    return lastHeld !== undefined && lastHeld < 0
}

/**
 * The entries of each date, paired first with first: money in is the payment, money out its tax.
 * Money out on its own is tax, unless it was paid on short shares: then it is the payment.
 */
export function dividendPayments(dividends: Dividend[], legs: unknown): DividendPayment[] {
    const dates = [...new Set(dividends.map(({ date }) => date))].sort()
    return dates.flatMap(date => {
        const ofDay = dividends.filter(entry => entry.date === date)
        const paid = ofDay.filter(({ amount }) => amount > 0)
        const taken = ofDay.filter(({ amount }) => amount < 0)
        const isShort = isShortPayment(legs, date)
        return Array.from({ length: Math.max(paid.length, taken.length) }, (_, index): DividendPayment => {
            const gross = paid[index]
            const tax = taken[index]
            if (gross) return { date, gross, ...(tax ? { tax } : {}) }
            return isShort ? { date, gross: tax } : { date, tax }
        })
    })
}

const noteOf = ({ gross, tax }: DividendPayment): string => gross?.note ?? tax?.note ?? ''

export function rowOf(payment: DividendPayment): DividendRow {
    return {
        date: payment.date,
        gross: payment.gross ? String(payment.gross.amount) : '',
        tax: payment.tax ? String(-payment.tax.amount) : '',
        note: noteOf(payment)
    }
}

const sameRow = (a: DividendRow, b: DividendRow): boolean =>
    a.date === b.date && a.gross === b.gross && a.tax === b.tax && a.note === b.note

/** The entries to save for a row. An untouched row gives back the entries it came from. */
export function entriesOfRow(row: DividendRow, original?: DividendPayment): Dividend[] {
    if (original && sameRow(row, rowOf(original))) {
        return [original.gross, original.tax].filter((entry): entry is Dividend => entry !== undefined)
    }
    const { date } = row
    const note = row.note.trim()
    const gross = Number(row.gross) || 0
    const tax = -Math.abs(Number(row.tax) || 0)
    // Each entry keeps its own note until the shown one changes, or the entry it came from goes away.
    const amountWithNote = original?.gross?.note ? gross : tax
    const keepsNotes = original && note === noteOf(original) && (!note || amountWithNote !== 0)
    // The row shows the gross entry's note only: a different one on the tax is not what was edited.
    const hiddenNote = original?.gross?.note && original.tax?.note !== original.gross.note ? original.tax?.note : ''
    const [grossNote, taxNote] = keepsNotes ? [original.gross?.note, original.tax?.note] : gross ? [note, hiddenNote] : ['', note]
    return dividendsOf({ dividends: [{ date, amount: gross, note: grossNote }, { date, amount: tax, note: taxNote }] })
}

/** To four places. Null when no shares were held. */
export function perShareOf(gross: number, shares: number): number | null {
    return shares ? Math.round(gross / shares * 10_000) / 10_000 : null
}

/** Null without shares, and with a PMCC's long calls: they are not shares. */
export function costPerShare(basis: HeldBasis, dividendTotal: number): CostPerShare | null {
    const { exactHeldShares: heldShares, longCallCost } = basis
    if (heldShares <= 0 || longCallCost !== 0) return null
    const paid = cents(basis.assignmentCostBasis / heldShares)
    const dividends = cents(dividendTotal / heldShares)
    const effective = cents(basis.effectiveCostBasis / heldShares)
    // The premium takes the rounding, so that the lines add up.
    return { paid, premium: cents(paid - dividends - effective), dividends, effective }
}

/** The dividends as a percent of what the held shares cost. Null when a payment was made on another number of shares. */
export function shareCostPercent(basis: HeldBasis, payments: DividendPayment[], legs: unknown, dividendTotal: number): number | null {
    if (!costPerShare(basis, dividendTotal) || !(basis.assignmentCostBasis > 0)) return null
    if (!payments.every(({ date }) => sharesOn(legs, date) === basis.exactHeldShares)) return null
    return cents(dividendTotal / basis.assignmentCostBasis * 100)
}
