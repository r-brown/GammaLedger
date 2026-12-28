// @vitest-environment jsdom
// The Dividends section of the trade form, on the markup of the real page.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { collectDividendsFromForm, enteredDividends, initializeDividendControls, renderDividendRows } from '../../src/trades/dividend-form'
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

describe('typed in', () => {
    it('saves complete rows and forgets blank ones', () => {
        click('add-dividend-button')
        type(0, 'date', '2026-12-10'); type(0, 'amount', '24.5'); type(0, 'note', ' Special ')
        click('add-dividend-button')
        expect(collect()).toEqual([{ date: '2026-12-10', amount: 24.5, note: 'Special' }])
    })
    it.each([['', '24', 'payment date'], ['2027-01-04', '24', 'future'], ['2026-12-10', '0', 'amount'], ['2026-12-10', '', 'amount']])('refuses %s with %s', (date, amount, reason) => {
        click('add-dividend-button')
        type(0, 'date', date); type(0, 'amount', amount)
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
        expect(document.querySelectorAll('.trade-dividend')).toHaveLength(2)
    })
    it('says when it finds nothing', () => {
        paste('hello')
        expect(notices[0]).toMatch(/^error/)
        expect($('dividend-paste-review').hidden).toBe(true)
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
        expect(card(held())).toMatch(/Dividends\$20\.402 payments, last/)
        // 100 on the shares + 20.40.
        expect(card(held())).toContain("Result at today's price$120.40")
        expect(card(held({}))).not.toContain('Dividends')
    })
    it('below the legs of the trade', () => {
        const breakdown = text(root => renderTradeBreakdownColumn(root, held(), context as never))
        expect(breakdown).toContain('Dividends: $20.40')
        expect(breakdown).toContain('(Withholding tax)')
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
