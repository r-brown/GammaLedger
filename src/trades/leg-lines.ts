// The legs of the trade form as lines grouped by trading day. A line opens the entry row of its leg.
// The fields hold the data and stay in the page; the lines only show what the fields say.

import type { LegFormRowOptions } from './leg-form'
import { formatCurrency } from '@utils/formatting'
import { parseCalendarDate, todayISO } from '@utils/dates'

export type LegRow = Record<string, string>

interface LegLinesContext {
    readonly currentDate: Date
    getLegsContainer(): HTMLElement | null
    calculateLegCashFlow(leg: Record<string, unknown>): number
    addLegFormRow(leg?: Record<string, unknown> | null, options?: LegFormRowOptions): HTMLElement | null
    arrangeLegLines(): void
    refreshLegLines(): void
}

const ACTIONS: Record<string, string> = { BTO: 'Buy to open', STO: 'Sell to open', BTC: 'Buy to close', STC: 'Sell to close' }
const TYPES: Record<string, string> = { CALL: 'Call', PUT: 'Put', STOCK: 'Stock', CASH: 'Cash settlement' }

const rowsIn = (container: Element | null | undefined) => Array.from(container?.querySelectorAll<HTMLElement>('.trade-leg') ?? [])
const fieldOf = (row: Element, name: string) => row.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-leg-field="${name}"]`)
const isOption = (leg: LegRow) => leg.type === 'CALL' || leg.type === 'PUT'
const opens = (leg: LegRow) => leg.orderType?.endsWith('O') ?? false
const sells = (leg: LegRow) => leg.orderType?.startsWith('S') ?? false
const contractOf = (leg: LegRow) => isOption(leg) ? [leg.type, Number(leg.strike), leg.expirationDate].join('|') : leg.type
/** The side of the position a leg belongs to: selling to open and buying to close are both short. */
const isShort = (leg: LegRow) => sells(leg) === opens(leg)

/** What the fields of a leg say, as text. */
export function readLegRow(row: Element): LegRow {
    const fields = row.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-leg-field]')
    return Object.fromEntries(Array.from(fields, field => [field.dataset.legField ?? '', field.value.trim()]))
}

/** What a leg needs before anything can be said about the trade. */
export function missingInLeg(leg: LegRow): string[] {
    return [
        !(Number(leg.quantity) > 0) && 'a quantity',
        isOption(leg) && !(Number(leg.strike) > 0) && 'a strike',
        isOption(leg) && !leg.expirationDate && 'an expiration',
        !leg.premium && (isOption(leg) ? 'a premium' : leg.type === 'STOCK' ? 'a price per share' : 'an amount'),
        !leg.executionDate && 'a trade date'
    ].filter(item => typeof item === 'string')
}

/** The rows in the order the legs are saved in. On the page they are sorted by day. */
export function legRowsAsEntered(container: Element | null): HTMLElement[] {
    return rowsIn(container).sort((a, b) => Number(a.dataset.entered ?? 0) - Number(b.dataset.entered ?? 0))
}

/** How many contracts of this leg are still open, going by all legs in the form. */
export function openQuantity(row: HTMLElement): number {
    const leg = readLegRow(row)
    return rowsIn(row.parentElement).map(readLegRow)
        .filter(other => contractOf(other) === contractOf(leg) && isShort(other) === isShort(leg))
        .reduce((sum, other) => sum + (opens(other) ? 1 : -1) * (Number(other.quantity) || 0), 0)
}

function dayText(date: string, now: Date): string {
    const day = parseCalendarDate(date)
    if (!day) return ''
    const year = day.getFullYear() === now.getFullYear() ? undefined : 'numeric'
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year }).format(day)
}

/** At least `least` decimals, and up to four where the price has them. */
function priceText(value: string, least: number): string {
    const typed = value.split('.')[1]?.replace(/0+$/, '').length ?? 0
    return formatCurrency(Number(value), { decimals: typed ? Math.min(4, Math.max(2, typed)) : least })
}

function cashText(cash: number | null): HTMLElement {
    const text = document.createElement('span')
    text.className = cash === null || cash === 0 ? 'trade-legs__cash' : `trade-legs__cash trade-legs__cash--${cash < 0 ? 'out' : 'in'}`
    text.textContent = cash === null ? 'No price yet' : formatCurrency(cash, { signed: true })
    return text
}

function cashOf(context: LegLinesContext, leg: LegRow): number | null {
    return leg.premium ? context.calculateLegCashFlow({ ...leg, multiplier: Number(leg.multiplier) || undefined }) : null
}

function contractText(leg: LegRow, now: Date): string {
    const strike = isOption(leg) && leg.strike ? `${priceText(leg.strike, 0)} ` : ''
    const expiration = isOption(leg) && leg.expirationDate ? `, ${dayText(leg.expirationDate, now)}` : ''
    return `${Number(leg.quantity) || 0} × ${strike}${TYPES[leg.type] ?? leg.type}${expiration}`
}

function whatHappened(rows: HTMLElement[]): string {
    if (rows.some(row => row.dataset.isAssignment === 'true')) return 'assigned'
    const legs = rows.map(readLegRow)
    const opened = legs.filter(opens), closed = legs.filter(leg => !opens(leg))
    if (!closed.length) return 'opened'
    if (!opened.length) return 'closed'
    const isRoll = closed.some(from => opened.some(to => isOption(from) && from.type === to.type
        && isShort(from) === isShort(to) && contractOf(from) !== contractOf(to)))
    return isRoll ? 'rolled' : 'opened and closed'
}

function refreshLine(context: LegLinesContext, row: HTMLElement): void {
    const leg = readLegRow(row)
    const show = (part: string, ...content: (string | Node)[]) => row.querySelector(`[data-leg-line="${part}"]`)?.replaceChildren(...content)
    // An estimated share price is not the user's own figure.
    const estimated = fieldOf(row, 'premium')?.dataset.inferred ? 'est. ' : 'at '
    show('action', ACTIONS[leg.orderType] ?? '')
    show('contract', contractText(leg, context.currentDate))
    show('price', leg.premium ? estimated + priceText(leg.premium, 2) : '')
    show('date', dayText(leg.executionDate, context.currentDate) || 'No date')
    show('cash', cashText(cashOf(context, leg)))
    row.querySelectorAll<HTMLElement>('[data-order-part]').forEach(button => {
        button.setAttribute('aria-pressed', String(leg.orderType?.includes(button.dataset.orderPart ?? '?')))
    })
    const close = row.querySelector<HTMLElement>('.trade-leg__close')
    if (close) close.hidden = !opens(leg) || openQuantity(row) <= 0
}

/** Writes the lines and the days again, without moving anything. */
export function refreshLegLines(this: LegLinesContext): void {
    const container = this.getLegsContainer()
    const rows = rowsIn(container)
    rows.forEach(row => refreshLine(this, row))
    container?.querySelectorAll<HTMLElement>('.trade-legs-day').forEach(heading => {
        const date = heading.dataset.day ?? ''
        const ofDay = rows.filter(row => fieldOf(row, 'executionDate')?.value === date)
        const amounts = ofDay.map(row => cashOf(this, readLegRow(row))).filter(cash => cash !== null)
        const title = document.createElement('span')
        const name = dayText(date, this.currentDate)
        title.textContent = !name ? 'No trade date yet' : ofDay.length ? `${name}, ${whatHappened(ofDay)}` : name
        heading.replaceChildren(title)
        if (name && amounts.length) heading.append(' ', cashText(amounts.reduce((sum, cash) => sum + cash, 0)))
    })
}

/** Sorts the lines by day, numbers them and puts a heading above each day. */
export function arrangeLegLines(this: LegLinesContext): void {
    const container = this.getLegsContainer()
    if (!container) return
    const focused = document.activeElement
    container.querySelectorAll('.trade-legs-day').forEach(heading => heading.remove())
    const dateOf = (row: HTMLElement) => fieldOf(row, 'executionDate')?.value ?? ''
    const rows = legRowsAsEntered(container)
    // Array.sort keeps the order of legs from the same day.
    rows.sort((a, b) => (dateOf(a) || '9999').localeCompare(dateOf(b) || '9999'))
    const hasDates = rows.some(dateOf)
    rows.forEach((row, index) => {
        const date = dateOf(row)
        if (hasDates && (index === 0 || dateOf(rows[index - 1]) !== date)) {
            const heading = document.createElement('div')
            heading.className = 'trade-legs-day'
            heading.dataset.day = date
            container.append(heading)
        }
        container.append(row)
        const number = row.querySelector('[data-leg-number]')
        if (number) number.textContent = String(index + 1)
    })
    this.refreshLegLines()
    // Moving a line takes the focus away from it.
    if (focused instanceof HTMLElement && focused !== document.activeElement && container.contains(focused)) focused.focus({ preventScroll: true })
}

/** Opens or closes the entry row of a leg. Any number of them can be open. */
export function setLegRowOpen(row: HTMLElement, open: boolean): void {
    const editor = row.querySelector<HTMLElement>('.trade-leg__editor')
    if (!editor) return
    editor.hidden = !open
    row.querySelector('.trade-leg__line')?.setAttribute('aria-expanded', String(open))
}

/** Closes the entry row and sorts the legs. The line stays where it was on the screen. */
function finishLeg(context: LegLinesContext, row: HTMLElement, line: HTMLElement): void {
    const before = line.getBoundingClientRect().top
    setLegRowOpen(row, false)
    line.focus({ preventScroll: true })
    context.arrangeLegLines()
    const moved = line.getBoundingClientRect().top - before
    if (moved) window.scrollBy(0, moved)
    // On a phone, Done can be further down than the screen is high.
    line.scrollIntoView({ block: 'nearest' })
}

function copyLeg(context: LegLinesContext, row: HTMLElement): void {
    const leg = readLegRow(row)
    const copy = context.addLegFormRow({
        ...leg, fees: leg.fees || undefined, premium: leg.premium || undefined, underlyingPrice: leg.underlyingPrice || null
    }, { open: true })
    if (copy) fieldOf(copy, 'quantity')?.focus()
}

/** The line, the two toggles and the buttons of a new row. */
export function wireLegLine(this: LegLinesContext, row: HTMLElement): void {
    const line = row.querySelector<HTMLButtonElement>('.trade-leg__line')
    const orderType = fieldOf(row, 'orderType')
    line?.addEventListener('click', () => {
        if (line.getAttribute('aria-expanded') === 'true') finishLeg(this, row, line)
        else setLegRowOpen(row, true)
    })
    row.querySelector('.trade-leg__done')?.addEventListener('click', () => line && finishLeg(this, row, line))
    row.querySelector('.trade-leg__copy')?.addEventListener('click', () => copyLeg(this, row))
    row.querySelectorAll<HTMLElement>('[data-order-part]').forEach(button => button.addEventListener('click', () => {
        if (!orderType) return
        const part = button.dataset.orderPart ?? ''
        const [side, , effect] = orderType.value
        orderType.value = part === 'B' || part === 'S' ? `${part}T${effect}` : `${side}${part}`
        orderType.dispatchEvent(new Event('change', { bubbles: true }))
    }))
    row.addEventListener('input', () => this.refreshLegLines())
    row.addEventListener('change', () => this.refreshLegLines())
    // The browser cannot point at a field that is out of sight.
    row.addEventListener('invalid', () => setLegRowOpen(row, true), true)
}

/** Today's price says nothing about a leg traded on another day. */
export function canUseCurrentPrice(input: HTMLInputElement, now: Date): boolean {
    const row = input.closest('.trade-leg')
    const date = row ? fieldOf(row, 'executionDate')?.value : ''
    return !input.value && (!date || date === todayISO(now))
}
