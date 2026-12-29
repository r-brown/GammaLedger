// The line above "Save Trade": what the typed legs cost, risk and need to break even,
// or what is still missing. It reads the form only and never complains about it.

import { positionOutlook } from '@calculations/position-outlook'
import type { PayoffPosition } from '@calculations/payoff'
import type { Dividend, EnrichedTrade } from '@types-gl/trade'
import { enteredDividends, refreshDividendRows } from '@trades/dividend-table'
import { dividendTotalOf } from '@trades/dividends'
import { legRowsAsEntered, missingInLeg, readLegRow } from '@trades/leg-lines'
import { showStrategyName } from './strategy-combobox'

type FormLeg = Record<string, unknown>
interface Figure { label: string; value: string }

export interface TradeFiguresContext {
    getLegsContainer(): HTMLElement | null
    summarizeLegs(legs: FormLeg[]): { cashFlow: number }
    getOpenPosition(trade: Record<string, unknown>): { positions: PayoffPosition[]; bookedCash: number } | null
    enrichTradeData(trade: Record<string, unknown>): EnrichedTrade
    formatCurrency(value: number): string
}

const HINT = 'Credit or debit, max risk and break-even appear here once the legs are filled in.'

const joined = (parts: string[]) => parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`

const toLeg = (row: Record<string, string>, index: number): FormLeg => ({
    ...row, id: `figures-${index}`,
    quantity: Number(row.quantity), premium: Number(row.premium), fees: Number(row.fees) || 0,
    strike: row.strike ? Number(row.strike) : null, multiplier: Number(row.multiplier) || undefined,
    underlyingPrice: row.underlyingPrice ? Number(row.underlyingPrice) : null
})

/** The figures of a trade as it will be saved. All of them include the fees. */
export function tradeFigures(this: TradeFiguresContext, trade: { ticker: string; strategy: string; legs: FormLeg[]; dividends?: Dividend[] }): Figure[] {
    const cash = this.summarizeLegs(trade.legs).cashFlow
    const received = dividendTotalOf(trade)
    const dividends = received ? [{ label: 'Dividends', value: this.formatCurrency(received) }] : []
    const open = this.getOpenPosition(trade)
    if (!open) return [{ label: 'Result', value: this.formatCurrency(cash + received) }, ...dividends]
    const { breakEvens } = positionOutlook(open.positions, open.bookedCash, null)
    const figures = [
        { label: cash < 0 ? 'Net debit' : 'Net credit', value: this.formatCurrency(Math.abs(cash)) },
        // The same figure that the tables show after saving.
        { label: 'Max risk', value: String(this.enrichTradeData({ ...trade }).maxRiskLabel ?? '—') }
    ]
    if (breakEvens.length) figures.push({ label: 'Break-even', value: joined(breakEvens.map(price => this.formatCurrency(price))) })
    return [...figures, ...dividends]
}

function describe(this: TradeFiguresContext): string | Figure[] {
    const container = this.getLegsContainer()
    const rows = Array.from(container?.querySelectorAll('.trade-leg') ?? [], readLegRow)
    if (!rows.some(row => row.strike || row.premium || row.expirationDate)) return HINT
    const gaps = rows.flatMap((row, index) => {
        const missing = missingInLeg(row)
        return missing.length ? [`Leg ${index + 1} needs ${joined(missing)}.`] : []
    })
    if (gaps.length) return gaps.join(' ')
    const valueOf = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null)?.value ?? ''
    return tradeFigures.call(this, { ticker: valueOf('ticker'), strategy: valueOf('strategy'), legs: legRowsAsEntered(container).map(readLegRow).map(toLeg), dividends: enteredDividends() })
}

export function updateTradeFigures(this: TradeFiguresContext): void {
    // Shares per payment come from the legs.
    refreshDividendRows()
    const root = document.getElementById('trade-figures')
    if (!root) return
    const found = describe.call(this)
    if (typeof found === 'string') {
        root.textContent = found
        return
    }
    root.replaceChildren(...found.map(({ label, value }) => {
        const figure = document.createElement('span')
        figure.className = 'trade-figure'
        const amount = document.createElement('strong')
        amount.textContent = value
        figure.append(`${label} `, amount)
        return figure
    }))
}

/** After code changed the form: legs added or removed, a trade loaded, fills pasted. */
export function refreshTradeForm(this: TradeFiguresContext): void {
    // The code that fills the form is still at work: read it when it is done.
    queueMicrotask(() => {
        showStrategyName()
        updateTradeFigures.call(this)
    })
}

export function setupTradeFigures(this: TradeFiguresContext): void {
    const form = document.getElementById('add-trade-form')
    form?.addEventListener('input', () => updateTradeFigures.call(this))
    form?.addEventListener('change', () => updateTradeFigures.call(this))
}
