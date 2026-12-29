// @vitest-environment jsdom
// The Dividends section of the trade form, on the markup of the real page.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { collectDividendsFromForm, enteredDividends, initializeDividendControls, renderDividendRows } from '../../src/trades/dividend-form'
import { focusDividendEntry, refreshDividendRows } from '../../src/trades/dividend-table'
import { renderPosition } from '../../src/ui/position-detail/position'
import { renderTradeBreakdownColumn } from '../../src/ui/tables/trade-breakdown-column'
import { renderGroupedMetrics } from '../../src/ui/dashboard/grouped-metrics'
import { renderHeadlineStrip } from '../../src/ui/dashboard/headline-strip'
import { tradeFigures } from '../../src/ui/trade-figures'
import { createContext } from './helpers/context'
import { shares, trade } from './helpers/legs'

const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html')
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const click = (id: string) => $(id).click()
let notices: string[]
let app: object

beforeEach(() => {
    notices = []
    document.body.innerHTML = page.getElementById('add-trade-form')!.outerHTML
    app = {
        currentDate: new Date('2026-12-22T18:00:00Z'),
        showNotification: (text: string, type: string) => { notices.push(`${type}: ${text}`) },
        updateTickerPreview() {}, refreshTradeForm() {}, formatCurrency: (value: number) => `$${value}`
    }
    initializeDividendControls.call(app as never)
})
const paste = (text: string) => {
    click('dividend-paste-toggle')
    $<HTMLTextAreaElement>('dividend-paste-input').value = text
    click('dividend-paste-parse')
}
const type = (row: number, field: string, value: string) => {
    document.querySelectorAll<HTMLInputElement>(`[data-dividend-field="${field}"]`)[row].value = value
}
const collect = () => collectDividendsFromForm.call(app as never)
const render = (dividends: unknown[] = []) => renderDividendRows.call(app as never, dividends)
const field = (row: number, name: string) => document.querySelectorAll<HTMLInputElement>(`[data-dividend-field="${name}"]`)[row]
const cell = (row: number, name: string) => document.querySelectorAll(`[data-dividend-cell="${name}"]`)[row].textContent
const rows = () => [...document.querySelectorAll<HTMLElement>('.trade-dividend')]
const filled = () => rows().filter(row => [...row.querySelectorAll<HTMLInputElement>('input:not([data-dividend-field="per-share"])')].some(input => input.value))
/** As a user types: the value, then the events the browser sends. */
const enter = (row: number, name: string, value: string) => {
    const input = field(row, name)
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
}
const press = (row: number, name: string) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    field(row, name).focus()
    field(row, name).dispatchEvent(event)
    return event
}
/** The legs of the form: shares bought on 20 March. */
const holdShares = (quantity: number) => {
    const values = { type: 'STOCK', orderType: 'BTO', quantity, multiplier: 1, executionDate: '2026-03-20' }
    $('trade-legs-container').innerHTML = `<div class="trade-leg">${Object.entries(values)
        .map(([name, value]) => `<input data-leg-field="${name}" value="${value}">`).join('')}</div>`
}

describe('typed in', () => {
    it('saves complete rows and forgets blank ones', () => {
        click('add-dividend-button')
        type(0, 'date', '2026-12-10'); type(0, 'gross', '24.5'); type(0, 'note', ' Special ')
        click('add-dividend-button')
        expect(collect()).toEqual([{ date: '2026-12-10', amount: 24.5, note: 'Special' }])
    })
    it.each([['', '24', 'payment date'], ['2027-01-04', '24', 'future'], ['2026-12-10', '0', 'amount'], ['2026-12-10', '', 'amount']])('refuses %s with %s', (date, amount, reason) => {
        click('add-dividend-button')
        type(0, 'date', date); type(0, 'gross', amount)
        expect(collect()).toBeNull()
        expect(notices.join()).toContain(reason)
    })
    it('shows the saved ones, and one can be removed', () => {
        renderDividendRows.call(app as never, [{ date: '2026-12-10', amount: 24 }, { date: '2026-09-10', amount: 22 }])
        expect(enteredDividends().map(entry => entry.amount)).toEqual([22, 24])
        document.querySelector<HTMLElement>('.trade-dividend__remove')!.click()
        expect(enteredDividends().map(entry => entry.amount)).toEqual([24])
        renderDividendRows.call(app as never)
        expect(enteredDividends()).toEqual([])
    })
})

describe('pasted', () => {
    it('adds nothing before the review is applied', () => {
        paste('XYZ 2026-12-10 24.00\nXYZ 2026-09-10 22.00')
        expect($('dividend-paste-review').hidden).toBe(false)
        expect($('dividend-paste-review-rows').textContent).toBe('2026-12-10XYZ$242026-09-10XYZ$22')
        expect(enteredDividends()).toEqual([])
        click('dividend-paste-apply')
        expect(enteredDividends()).toHaveLength(2)
        expect($<HTMLInputElement>('ticker').value).toBe('XYZ')
        expect($('dividend-paste-panel').classList.contains('is-hidden')).toBe(true)
    })
    it('skips payments the form already has', () => {
        renderDividendRows.call(app as never, [{ date: '2026-12-10', amount: 24 }])
        paste('XYZ 2026-12-10 24.00\nXYZ 2026-09-10 22.00')
        click('dividend-paste-apply')
        expect(enteredDividends()).toHaveLength(2)
        expect(notices.join()).toContain('Skipped 1 already in the form')
    })
    it('asks for the ticker when the text has several', () => {
        paste('XYZ 2026-12-10 24.00\nABC 2026-12-10 9.00')
        click('dividend-paste-apply')
        expect(notices.join()).toContain('Enter the ticker')
        expect(enteredDividends()).toEqual([])
        $<HTMLInputElement>('ticker').value = 'XYZ'
        click('dividend-paste-apply')
        expect(enteredDividends().map(entry => entry.amount)).toEqual([24])
        expect(notices.at(-1)).toContain('Skipped dividends of ABC')
    })
    it('asks for the ticker when the text has only names of companies', () => {
        paste('12/01/2026 MSFT MICROSOFT CORP DIVIDEND 24.00\n12/01/2026 AAPL APPLE INC DIVIDEND 9.00')
        click('dividend-paste-apply')
        expect(notices.join()).toContain('Enter the ticker')
        expect(enteredDividends()).toEqual([])
    })
    it('adds nothing when the ticker was changed to another one after the review', () => {
        paste('XYZ 2026-12-10 24.00')
        $<HTMLInputElement>('ticker').value = 'ABC'
        click('dividend-paste-apply')
        expect(enteredDividends()).toEqual([])
        expect(notices.at(-1)).toMatch(/^error.*XYZ/)
    })
    it('keeps a row that is only half filled in', () => {
        click('add-dividend-button')
        type(0, 'date', '2026-12-09')
        paste('XYZ 2026-12-10 24.00')
        click('dividend-paste-apply')
        expect(filled()).toHaveLength(2)
        expect(rows().map((_, row) => field(row, 'date').value).filter(date => date === '2026-12-09')).toHaveLength(1)
        expect(enteredDividends()).toEqual([{ date: '2026-12-10', amount: 24 }])
    })
    it('puts a pasted payment and its tax in one row, and keeps the notes it has', () => {
        render([{ date: '2026-09-10', amount: 22, note: 'Q3' }])
        paste('XYZ 2026-12-10 24.00\nWithholding Tax,Data,USD,2026-12-10,XYZ(US0378331005) Cash Dividend USD 0.24 per Share - US Tax,-4')
        click('dividend-paste-apply')
        expect(filled()).toHaveLength(2)
        expect([field(1, 'gross').value, field(1, 'tax').value]).toEqual(['24', '4'])
        expect(enteredDividends()[0]).toEqual({ date: '2026-09-10', amount: 22, note: 'Q3' })
    })
    it('says when it finds nothing', () => {
        paste('hello')
        expect(notices[0]).toMatch(/^error/)
        expect($('dividend-paste-review').hidden).toBe(true)
    })
})

describe('the table', () => {
    it('shows one row for a payment and its tax, and saves both as they were', () => {
        const saved = [{ date: '2026-12-10', amount: 24, note: 'Q4' }, { date: '2026-12-10', amount: -3.6, note: 'NRA' }]
        render(saved)
        expect(filled()).toHaveLength(1)
        expect([field(0, 'gross').value, field(0, 'tax').value, field(0, 'note').value]).toEqual(['24', '3.6', 'Q4'])
        expect(cell(0, 'net')).toBe('+$20.40')
        expect(collect()).toEqual(saved)
    })
    it('is there only with rows, and the button only without', () => {
        const state = () => [$('add-dividend-button').hidden, $('trade-dividends-container').hidden]
        render([{ date: '2026-12-10', amount: 24 }])
        expect(state()).toEqual([true, false])
        render()
        expect(state()).toEqual([false, true])
        click('add-dividend-button')
        expect(state()).toEqual([true, false])
        rows()[0].querySelector<HTMLElement>('.trade-dividend__remove')!.click()
        expect(state()).toEqual([false, true])
    })
    it('keeps one blank row at the end, which cannot be removed', () => {
        click('add-dividend-button')
        enter(0, 'date', '2026-12-10')
        enter(0, 'gross', '24')
        expect(rows()).toHaveLength(2)
        expect(rows().map(row => row.querySelector<HTMLElement>('.trade-dividend__remove')!.hidden)).toEqual([false, true])
        rows()[0].querySelector<HTMLElement>('.trade-dividend__remove')!.click()
        expect(rows()).toHaveLength(0)
    })
    it('shows shares, per share and totals', () => {
        holdShares(100)
        render([{ date: '2026-06-01', amount: 24 }, { date: '2026-06-01', amount: -3.6 }, { date: '2026-09-01', amount: 26 }])
        expect([cell(0, 'shares'), field(0, 'per-share').value, field(1, 'per-share').value]).toEqual(['100', '0.24', '0.26'])
        expect(['count', 'per-share', 'gross', 'tax', 'net'].map(name => $(`trade-dividends-${name}`).textContent))
            .toEqual(['2 payments', '$0.50', '$50.00', '\u2212$3.60', '+$46.40'])
    })
    it('shows and uses fractions of a share', () => {
        holdShares(1.234567)
        render([{ date: '2026-06-01', amount: 2.47 }])
        // 2.47 / 1.234567 = 2.0007.
        expect([cell(0, 'shares'), field(0, 'per-share').value]).toEqual(['1.234567', '2.0007'])
        field(0, 'per-share').focus()
        enter(0, 'per-share', '10')
        expect(field(0, 'gross').value).toBe('12.35')
    })
    it('has no per share without shares on the date', () => {
        holdShares(100)
        render([{ date: '2026-03-01', amount: 24 }, { date: '2026-06-01', amount: 26 }])
        expect([cell(0, 'shares'), field(0, 'per-share').value, field(0, 'per-share').disabled]).toEqual(['—', '', true])
        expect($('trade-dividends-per-share').textContent).toBe('—')
    })
    it('fills gross from per share, and keeps it when the legs change', () => {
        holdShares(100)
        click('add-dividend-button')
        enter(0, 'date', '2026-12-10')
        field(0, 'per-share').focus()
        enter(0, 'per-share', '0.26')
        expect(field(0, 'gross').value).toBe('26.00')
        field(0, 'per-share').blur()
        holdShares(200)
        refreshDividendRows()
        expect([field(0, 'gross').value, field(0, 'per-share').value]).toEqual(['26.00', '0.13'])
    })
    it('does not wipe gross when per share is cleared', () => {
        holdShares(100)
        render([{ date: '2026-12-10', amount: 24 }])
        field(0, 'per-share').focus()
        enter(0, 'per-share', '')
        expect(field(0, 'gross').value).toBe('24')
    })
    it('drops a minus typed into tax', () => {
        click('add-dividend-button')
        enter(0, 'date', '2026-12-10')
        enter(0, 'tax', '-3.6')
        expect(field(0, 'tax').value).toBe('3.6')
        expect(collect()).toEqual([{ date: '2026-12-10', amount: -3.6 }])
    })
    it('moves to the next row on Enter and leaves the form alone', () => {
        click('add-dividend-button')
        type(0, 'date', '2026-12-10'); type(0, 'gross', '24')
        expect(press(0, 'note').defaultPrevented).toBe(true)
        expect(rows()).toHaveLength(2)
        expect(document.activeElement).toBe(field(1, 'date'))
        expect(press(1, 'gross').defaultPrevented).toBe(true)
        expect([rows().length, document.activeElement]).toEqual([2, field(1, 'date')])
    })
    it('names the date in the label of each field', () => {
        render([{ date: '2026-12-10', amount: 24 }])
        expect([field(0, 'gross'), field(1, 'gross')].map(input => input.getAttribute('aria-label')))
            .toEqual(['Gross, Dec 10, 2026', 'Gross, new dividend'])
    })
    it('focuses the blank row from outside', () => {
        render([{ date: '2026-12-10', amount: 24 }])
        focusDividendEntry()
        expect(document.activeElement).toBe(field(1, 'date'))
    })
})

describe('shown', () => {
    // Bought 100 at 40, dividends 24 - 3.60 = 20.40.
    const dividends = [{ date: '2026-12-10', amount: 24 }, { date: '2026-12-10', amount: -3.6, note: 'Withholding tax' }]
    const context = createContext({ quotes: { TST: 41 } })
    const held = (extra = { dividends } as object) => context.enrichTradeData(trade('Long Stock', [shares('BTO', 40, 100)], extra))
    const text = (render: (root: HTMLElement) => void) => { const root = document.createElement('div'); render(root); return root.textContent! }

    it('on the ticker card, only when there are any', () => {
        const card = (item: object) => text(root => renderPosition(root, context as never, 'TST', item as never, 41))
        // One payment: the two entries are its gross and its tax.
        expect(card(held())).toMatch(/Dividends\$20\.401 payment, last/)
        // 100 on the shares + 20.40.
        expect(card(held())).toContain("Result at today's price$120.40")
        expect(card(held({}))).not.toContain('Dividends')
    })
    it('below the legs of the trade', () => {
        const breakdown = text(root => renderTradeBreakdownColumn(root, held(), context as never))
        expect(breakdown).toContain('Dividends: $20.40')
        // Each payment is listed in the Dividends card instead.
        expect(breakdown).not.toContain('(Withholding tax)')
    })
    it('on the dashboard, in a sum that adds up', () => {
        document.body.innerHTML = '<div id="grouped-metrics"></div><div id="headline-strip"></div>'
        const draw = (item: Record<string, unknown>) => {
            const stats = context.stats([item])
            renderGroupedMetrics.call(context as never, stats)
            renderHeadlineStrip.call(context as never, stats)
            return Object.fromEntries([...document.querySelectorAll('.bridge-row')].map(row =>
                [row.querySelector('.bridge-label span')!.firstChild!.textContent!.trim(), row.querySelector('.bridge-val')!.textContent]))
        }
        expect(draw(held())).toMatchObject({ '+ Dividends': '+$20', '+ Open-trade realized': '$0', '= Realized P&L': '+$20', '+ Unrealized': '+$100', '= Total P&L': '+$120' })
        expect($('headline-strip').textContent).toContain('incl. +$20 dividends')
        expect(draw(held({}))).not.toHaveProperty('+ Dividends')
    })
    it('below the trade form', () => {
        const figures = tradeFigures.call(context as never, { ticker: 'TST', strategy: 'Long Stock', legs: [shares('BTO', 40, 100)] as never, dividends })
        // 4000 - 20.40 = 3979.60 for 100 shares: $39.80.
        expect(figures).toEqual(expect.arrayContaining([{ label: 'Break-even', value: '$39.80' }, { label: 'Dividends', value: '$20.40' }]))
    })
})
