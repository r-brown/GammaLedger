// The "Dividends" section of the trade form: one row per payment, typed or pasted.
// Uses the .call(this, …) delegation pattern.

import type { ToastVariant } from '@types-gl/common'
import type { Dividend } from '@types-gl/trade'
import { todayISO } from '@utils/dates'
import { parsePastedDividends, type DividendPasteResult } from './dividend-paste'
import { dividendsOf } from './dividends'

interface DividendFormContext {
    readonly currentDate: Date
    showNotification(message: string, type?: ToastVariant): void
    updateTickerPreview(ticker: string): void
    refreshTradeForm(): void
    formatCurrency(value: unknown): string
}

const FIELDS = ['date', 'amount', 'note'] as const
type Field = typeof FIELDS[number]

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null
const container = () => byId('trade-dividends-container')
const rowsOf = () => Array.from(container()?.querySelectorAll<HTMLElement>('.trade-dividend') ?? [])
const fieldOf = (row: HTMLElement, field: Field) => row.querySelector<HTMLInputElement>(`[data-dividend-field="${field}"]`)!
const valuesOf = (row: HTMLElement) => ({
    date: fieldOf(row, 'date').value, amount: fieldOf(row, 'amount').value.trim(), note: fieldOf(row, 'note').value.trim()
})
const isBlank = ({ date, amount, note }: ReturnType<typeof valuesOf>) => !date && !amount && !note

/** The rows that are filled in so far, for the figures below the form. */
export const enteredDividends = (): Dividend[] => dividendsOf({ dividends: rowsOf().map(valuesOf) })

function buildField(field: Field, label: string, value: string): HTMLElement {
    const group = document.createElement('div')
    group.className = 'form-group'
    const caption = document.createElement('label')
    caption.className = 'form-label'
    caption.textContent = label
    const input = document.createElement('input')
    input.className = 'form-control'
    input.type = { date: 'date', amount: 'number', note: 'text' }[field]
    if (field === 'amount') input.step = '0.01'
    if (field === 'note') input.placeholder = 'Optional'
    input.dataset.dividendField = field
    input.value = value
    input.id = `dividend-${field}-${Math.random().toString(36).slice(2)}`
    caption.htmlFor = input.id
    group.append(caption, input)
    return group
}

function addRow(app: DividendFormContext, entry: Partial<Dividend> = {}): HTMLElement {
    const row = document.createElement('div')
    row.className = 'trade-dividend'
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'btn btn--sm btn--secondary trade-dividend__remove'
    remove.textContent = 'Remove'
    remove.setAttribute('aria-label', 'Remove dividend')
    remove.addEventListener('click', () => {
        row.remove()
        app.refreshTradeForm()
        byId('add-dividend-button')?.focus()
    })
    row.append(
        buildField('date', 'Payment date', entry.date ?? ''),
        buildField('amount', 'Amount ($)', entry.amount === undefined ? '' : String(entry.amount)),
        buildField('note', 'Note', entry.note ?? ''),
        remove
    )
    container()?.append(row)
    return row
}

export function renderDividendRows(this: DividendFormContext, dividends: unknown = []): void {
    container()?.replaceChildren()
    for (const entry of dividendsOf({ dividends })) addRow(this, entry)
}

/** The dividends to save. Null, with a message and the field in focus, when a row is not complete. */
export function collectDividendsFromForm(this: DividendFormContext): Dividend[] | null {
    const today = todayISO(this.currentDate)
    for (const [index, row] of rowsOf().entries()) {
        const values = valuesOf(row)
        if (isBlank(values)) continue
        const problem: [Field, string] | null = !values.date ? ['date', 'needs a payment date']
            : values.date > today ? ['date', 'has a payment date in the future']
                : !Number(values.amount) ? ['amount', 'needs an amount']
                    : null
        if (!problem) continue
        this.showNotification(`Dividend ${index + 1} ${problem[1]}.`, 'error')
        fieldOf(row, problem[0]).focus()
        return null
    }
    return enteredDividends()
}

const formTicker = () => byId<HTMLInputElement>('ticker')?.value.trim().toUpperCase() ?? ''

/** Adds the reviewed payments to the form, except those it already has. */
function applyPasted(app: DividendFormContext, { dividends, warnings, needsTicker }: DividendPasteResult): boolean {
    if (!dividends.length) {
        app.showNotification(warnings.join('\n'), 'error')
        return false
    }
    const tickers = [...new Set(dividends.map(({ ticker }) => ticker).filter(Boolean))]
    if (!formTicker() && tickers.length > 1) {
        app.showNotification(`The text has dividends of ${tickers.join(', ')}. Enter the ticker of this trade first.`, 'error')
        return false
    }
    if (needsTicker) {
        app.showNotification('The text names companies without a clear ticker. Enter the ticker of this trade first.', 'error')
        return false
    }
    const input = byId<HTMLInputElement>('ticker')
    if (input && !formTicker() && tickers.length) {
        input.value = tickers[0]
        app.updateTickerPreview(tickers[0])
    }
    const keyOf = ({ date, amount }: Dividend) => `${date}|${amount.toFixed(2)}`
    const known = new Set(enteredDividends().map(keyOf))
    const added = dividends.filter(entry => !known.has(keyOf(entry)))
    if (added.length) rowsOf().filter(row => isBlank(valuesOf(row))).forEach(row => row.remove())
    for (const entry of added) addRow(app, entry)
    app.refreshTradeForm()

    const duplicates = dividends.length - added.length
    const messages = [`Added ${added.length} dividend${added.length === 1 ? '' : 's'}.`]
    if (duplicates) messages.push(`Skipped ${duplicates} already in the form.`)
    app.showNotification([...messages, ...warnings].join('\n'), warnings.length ? 'warning' : 'success')
    return true
}

function showReview(app: DividendFormContext, { dividends, warnings }: DividendPasteResult): void {
    byId('dividend-paste-review-title')!.textContent = `${dividends.length} dividend${dividends.length === 1 ? '' : 's'} found`
    byId('dividend-paste-review-rows')!.replaceChildren(...dividends.map(({ ticker, date, amount, note }) => {
        const row = document.createElement('tr')
        for (const text of [date, ticker || '—', app.formatCurrency(amount), note ?? '']) {
            const cell = document.createElement('td')
            cell.textContent = text
            row.append(cell)
        }
        return row
    }))
    const notes = byId('dividend-paste-review-warnings')!
    notes.hidden = !warnings.length
    notes.textContent = warnings.join('\n')
}

export function initializeDividendControls(this: DividendFormContext): void {
    const toggle = byId('dividend-paste-toggle')
    const panel = byId('dividend-paste-panel')
    const input = byId<HTMLTextAreaElement>('dividend-paste-input')
    const editor = byId('dividend-paste-editor')
    const review = byId('dividend-paste-review')
    if (!toggle || !panel || !input || !editor || !review) return
    let isReviewed = false
    const parse = () => parsePastedDividends(input.value, { today: todayISO(this.currentDate), ticker: formTicker() })

    const showEditor = () => {
        isReviewed = false
        editor.hidden = false
        review.hidden = true
    }
    const close = () => {
        showEditor()
        input.value = ''
        panel.classList.add('is-hidden')
        toggle.setAttribute('aria-expanded', 'false')
    }
    const on = (id: string, action: () => void) => byId(id)?.addEventListener('click', action)

    on('add-dividend-button', () => {
        fieldOf(addRow(this), 'date').focus()
        this.refreshTradeForm()
    })
    on('dividend-paste-toggle', () => {
        const isOpen = !panel.classList.toggle('is-hidden')
        toggle.setAttribute('aria-expanded', String(isOpen))
        showEditor()
        if (isOpen) input.focus()
    })
    on('dividend-paste-parse', () => {
        const result = parse()
        if (!result.dividends.length) {
            this.showNotification(result.warnings.join('\n'), 'error')
            return
        }
        isReviewed = true
        showReview(this, result)
        editor.hidden = true
        review.hidden = false
    })
    // Read again: the ticker may have been entered or changed since the review.
    on('dividend-paste-apply', () => { if (isReviewed && applyPasted(this, parse())) close() })
    on('dividend-paste-edit', () => { showEditor(); input.focus() })
    on('dividend-paste-cancel', close)
    byId('add-trade-form')?.addEventListener('reset', close)
}
