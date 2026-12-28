// The "Dividends" section of the trade form: saving what the table holds, and pasting payments
// into it. Uses the .call(this, …) delegation pattern.

import type { ToastVariant } from '@types-gl/common'
import type { Dividend } from '@types-gl/trade'
import { todayISO } from '@utils/dates'
import { parsePastedDividends, type DividendPasteResult } from './dividend-paste'
import {
    dividendRows, enteredDividends, entriesOf, fieldOf, focusDividendEntry, isBlank, renderTable, valuesOf, wireDividendTable
} from './dividend-table'
import { dividendsOf } from './dividends'

export { enteredDividends }

interface DividendFormContext {
    readonly currentDate: Date
    showNotification(message: string, type?: ToastVariant): void
    updateTickerPreview(ticker: string): void
    refreshTradeForm(): void
    formatCurrency(value: unknown): string
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null

export function renderDividendRows(this: DividendFormContext, dividends: unknown = []): void {
    renderTable(dividendsOf({ dividends }))
}

/** The dividends to save. Null, with a message and the field in focus, when a row is not complete. */
export function collectDividendsFromForm(this: DividendFormContext): Dividend[] | null {
    const today = todayISO(this.currentDate)
    for (const [index, row] of dividendRows().entries()) {
        const values = valuesOf(row)
        if (isBlank(values)) continue
        const problem: ['date' | 'gross', string] | null = !values.date ? ['date', 'needs a payment date']
            : values.date > today ? ['date', 'has a payment date in the future']
                : !entriesOf(row).length ? ['gross', 'needs an amount']
                    : null
        if (!problem) continue
        this.showNotification(`Dividend ${index + 1} ${problem[1]}.`, 'error')
        fieldOf(row, problem[0]).focus()
        return null
    }
    return enteredDividends()
}

const formTicker = () => byId<HTMLInputElement>('ticker')?.value.trim().toUpperCase() ?? ''

/** Groups the new entries with those of the finished rows. Unfinished rows stay as typed. */
function addToTable(added: Dividend[]): void {
    const rows = dividendRows().filter(row => !isBlank(valuesOf(row)))
    const finished = rows.filter(row => valuesOf(row).date && entriesOf(row).length)
    renderTable([...finished.flatMap(entriesOf), ...added], rows.filter(row => !finished.includes(row)))
}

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
    if (added.length) addToTable(added)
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

    wireDividendTable(() => this.refreshTradeForm())
    on('add-dividend-button', () => {
        focusDividendEntry()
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
