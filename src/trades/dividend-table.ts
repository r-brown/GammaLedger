// The dividend table of the trade form: one row per payment, with a blank row at the end that
// takes the next one. Date, gross, tax and note hold the data. Per share follows Gross, or fills it
// when typed. Shares, net and totals only show the data.

import type { Dividend } from '@types-gl/trade'
import { parseCalendarDate } from '@utils/dates'
import { formatCurrency } from '@utils/formatting'
import { dividendPayments, entriesOfRow, perShareOf, rowOf, sharesOn, type DividendPayment, type DividendRow } from './dividend-rows'
import { dividendsOf, sumDividends } from './dividends'
import { legRowsAsEntered, readLegRow } from './leg-lines'

type Field = 'date' | 'per-share' | 'gross' | 'tax' | 'note'
type Column = Field | 'shares' | 'net'

const COLUMNS: Column[] = ['date', 'shares', 'per-share', 'gross', 'tax', 'net', 'note']
const LABELS: Record<Column, string> = {
    date: 'Paid', shares: 'Shares', 'per-share': 'Per share ≈', gross: 'Gross', tax: 'Tax withheld', net: 'Net', note: 'Note'
}
const INPUTS: Record<Field, { type: string; step?: string; placeholder?: string }> = {
    date: { type: 'date' }, 'per-share': { type: 'number', step: 'any' }, gross: { type: 'number', step: '0.01' },
    tax: { type: 'number', step: '0.01' }, note: { type: 'text', placeholder: 'Optional' }
}
const NONE = '—'

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null
const body = () => byId('trade-dividends-rows')
export const dividendRows = (): HTMLElement[] => Array.from(body()?.querySelectorAll<HTMLElement>('.trade-dividend') ?? [])
export const fieldOf = (row: HTMLElement, field: Field) => row.querySelector<HTMLInputElement>(`[data-dividend-field="${field}"]`)!
const cellOf = (row: HTMLElement, column: Column) => row.querySelector<HTMLElement>(`[data-dividend-cell="${column}"]`)!
const formLegs = () => legRowsAsEntered(byId('trade-legs-container')).map(readLegRow)

export const valuesOf = (row: HTMLElement): DividendRow => ({
    date: fieldOf(row, 'date').value, gross: fieldOf(row, 'gross').value.trim(),
    tax: fieldOf(row, 'tax').value.trim(), note: fieldOf(row, 'note').value.trim()
})
export const isBlank = ({ date, gross, tax, note }: DividendRow) => !date && !gross && !tax && !note

/** The saved entries a row was filled from. */
function originalOf(row: HTMLElement): DividendPayment | undefined {
    if (!row.dataset.original) return undefined
    const [gross, tax]: unknown[] = JSON.parse(row.dataset.original)
    const read = (entry: unknown) => dividendsOf({ dividends: [entry] })[0]
    return { date: row.dataset.date ?? '', gross: read(gross), tax: read(tax) }
}

export const entriesOf = (row: HTMLElement): Dividend[] => entriesOfRow(valuesOf(row), originalOf(row))

/** The entries that are filled in so far, for the figures below the form. */
export const enteredDividends = (): Dividend[] => dividendsOf({ dividends: dividendRows().flatMap(entriesOf) })

function buildCell(column: Column): HTMLElement {
    const cell = document.createElement('td')
    cell.dataset.label = LABELS[column]
    if (column === 'shares' || column === 'net') {
        cell.dataset.dividendCell = column
        return cell
    }
    const { type, step, placeholder } = INPUTS[column]
    const input = document.createElement('input')
    input.className = 'form-control'
    input.type = type
    if (step) input.step = step
    if (placeholder) input.placeholder = placeholder
    input.dataset.dividendField = column
    cell.append(input)
    return cell
}

function buildRow(payment?: DividendPayment): HTMLElement {
    const row = document.createElement('tr')
    row.className = 'trade-dividend'
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'trade-dividend__remove'
    remove.textContent = '×'
    const last = document.createElement('td')
    last.append(remove)
    row.append(...COLUMNS.map(buildCell), last)
    if (payment) {
        row.dataset.date = payment.date
        row.dataset.original = JSON.stringify([payment.gross ?? null, payment.tax ?? null])
        const { date, gross, tax, note } = rowOf(payment)
        for (const [field, value] of Object.entries({ date, gross, tax, note })) fieldOf(row, field as Field).value = value
    }
    return row
}

export function ensureBlankRow(): void {
    const last = dividendRows().at(-1)
    if (!last || !isBlank(valuesOf(last))) body()?.append(buildRow())
}

/** Replaces the table with these entries, followed by rows that are not complete yet. */
export function renderTable(entries: Dividend[], unfinished: HTMLElement[] = []): void {
    const payments = dividendPayments(dividendsOf({ dividends: entries }), formLegs())
    body()?.replaceChildren(...payments.map(buildRow), ...unfinished)
    if (dividendRows().length) ensureBlankRow()
    refreshDividendRows()
}

const dayText = (date: string): string => {
    const day = parseCalendarDate(date)
    return day ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(day) : 'new dividend'
}

/** Cents, or up to four places where the figure has them. */
const rateText = (rate: number): string =>
    formatCurrency(rate, { decimals: Math.abs(rate * 100 - Math.round(rate * 100)) < 1e-6 ? 2 : 4 })

interface Figures { gross: number; tax: number; rate: number | null; net: number }

function refreshRow(row: HTMLElement, legs: unknown, rowCount: number): Figures | null {
    const values = valuesOf(row)
    const blank = isBlank(values)
    const shares = values.date ? sharesOn(legs, values.date) : 0
    cellOf(row, 'shares').textContent = shares ? shares.toLocaleString('en-US', { maximumFractionDigits: 6 }) : NONE

    const gross = Number(values.gross) || 0
    const rate = values.gross ? perShareOf(gross, shares) : null
    const perShare = fieldOf(row, 'per-share')
    perShare.disabled = !shares
    perShare.placeholder = shares ? '' : NONE
    // Not while it is typed in: the figure would change under the cursor.
    if (perShare !== document.activeElement) perShare.value = rate === null ? '' : String(rate)

    const entries = entriesOf(row)
    const net = sumDividends(entries)
    cellOf(row, 'net').textContent = entries.length ? formatCurrency(net, { signed: true }) : NONE

    const day = dayText(values.date)
    for (const input of row.querySelectorAll<HTMLInputElement>('[data-dividend-field]')) {
        input.setAttribute('aria-label', `${LABELS[input.dataset.dividendField as Field]}, ${day}`)
    }
    const remove = row.querySelector<HTMLButtonElement>('.trade-dividend__remove')!
    remove.setAttribute('aria-label', `Remove dividend, ${day}`)
    remove.hidden = blank && rowCount > 1
    return blank ? null : { gross, tax: -Math.abs(Number(values.tax) || 0), rate, net }
}

function writeTotals(filled: Figures[]): void {
    const sum = (amounts: number[]) => sumDividends(amounts.map(amount => ({ date: '', amount })))
    const rates = filled.map(({ rate }) => rate).filter(rate => rate !== null)
    const totals = {
        count: `${filled.length} payment${filled.length === 1 ? '' : 's'}`,
        // A sum over some of the payments only would be a wrong figure.
        'per-share': filled.length && rates.length === filled.length ? rateText(rates.reduce((a, b) => a + b, 0)) : NONE,
        gross: formatCurrency(sum(filled.map(({ gross }) => gross))),
        tax: formatCurrency(sum(filled.map(({ tax }) => tax)), { signed: true }),
        net: formatCurrency(sum(filled.map(({ net }) => net)), { signed: true })
    }
    for (const [name, text] of Object.entries(totals)) {
        const cell = byId(`trade-dividends-${name}`)
        if (cell) cell.textContent = text
    }
}

/** Writes what the fields and the legs say. It never changes Gross or Tax. */
export function refreshDividendRows(): void {
    const container = byId('trade-dividends-container')
    if (!container) return
    const rows = dividendRows()
    container.hidden = !rows.length
    const add = byId('add-dividend-button')
    if (add) add.hidden = rows.length > 0
    const legs = formLegs()
    writeTotals(rows.map(row => refreshRow(row, legs, rows.length)).filter(figures => figures !== null))
}

/** Puts the cursor where the next payment is typed. */
export function focusDividendEntry(): void {
    ensureBlankRow()
    refreshDividendRows()
    const row = dividendRows().at(-1)
    if (!row) return
    const date = fieldOf(row, 'date')
    date.focus({ preventScroll: true })
    date.scrollIntoView?.({ block: 'center' })
}

function fillGross(row: HTMLElement): void {
    const perShare = Number(fieldOf(row, 'per-share').value)
    const shares = sharesOn(formLegs(), fieldOf(row, 'date').value)
    // Nothing while the figure is empty or not typed to the end: that would wipe Gross.
    if (perShare && shares) fieldOf(row, 'gross').value = (perShare * shares).toFixed(2)
}

function removeRow(row: HTMLElement): void {
    row.remove()
    if (dividendRows().every(other => isBlank(valuesOf(other)))) body()?.replaceChildren()
    else ensureBlankRow()
    refreshDividendRows()
    const next = dividendRows().at(-1)
    if (next) fieldOf(next, 'date').focus()
    else byId('add-dividend-button')?.focus()
}

/** Enter goes on to the next row. It must not save the trade. */
function goToNextRow(row: HTMLElement): void {
    if (!isBlank(valuesOf(row))) ensureBlankRow()
    refreshDividendRows()
    const rows = dividendRows()
    fieldOf(rows[rows.indexOf(row) + 1] ?? row, 'date').focus()
}

/** Events of all rows. `changed` runs when a change did not come from a field. */
export function wireDividendTable(changed: () => void): void {
    const table = body()
    const rowFrom = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>('.trade-dividend') : null
    const isField = (target: EventTarget | null, field: Field) => target instanceof HTMLInputElement && target.dataset.dividendField === field
    table?.addEventListener('input', event => {
        const row = rowFrom(event.target)
        if (!row) return
        if (isField(event.target, 'per-share')) fillGross(row)
        ensureBlankRow()
        refreshDividendRows()
    })
    table?.addEventListener('change', event => {
        const input = event.target
        if (input instanceof HTMLInputElement && isField(input, 'tax') && input.value.startsWith('-')) {
            input.value = String(Math.abs(Number(input.value)))
        }
        refreshDividendRows()
    })
    table?.addEventListener('keydown', event => {
        const row = rowFrom(event.target)
        if (!row || event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
        event.preventDefault()
        goToNextRow(row)
    })
    table?.addEventListener('click', event => {
        const row = rowFrom(event.target)
        if (!row || !(event.target instanceof Element) || !event.target.closest('.trade-dividend__remove')) return
        removeRow(row)
        changed()
    })
}
