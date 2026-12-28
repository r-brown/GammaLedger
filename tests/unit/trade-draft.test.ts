// @vitest-environment jsdom
// A trade that is being typed in is still there after a look at another page.
import { beforeEach, expect, it, vi } from 'vitest'
import * as views from '../../src/ui/views'
import { createApp } from './helpers/app'

function createForm(changes: Record<string, unknown> = {}) {
    document.body.innerHTML = `
        <h1 id="page-title"></h1>
        <div class="view dashboard-view"></div><div class="view trades-list-view"></div>
        <div class="view add-trade-view"><form id="add-trade-form">
            <input id="ticker" name="ticker"><textarea name="notes"></textarea>
            <select id="strategy" name="strategy"><option value="">-</option><option>Wheel</option></select>
        </form></div>`
    const app = Object.assign(createApp(), {
        currentEditingId: null, currentEditingTrade: null, blankTradeForm: null, currentDate: new Date('2026-12-23T12:00:00'),
        renderDividendRows() {}, renderLegForms: vi.fn(), buildStrategyTemplateLegs: () => null, setTodayDate: vi.fn(), updateTickerPreview: vi.fn(),
        syncQuoteScopesToActiveView: vi.fn(), releaseCreditPlaybookGrid: vi.fn(), stopQuoteAutoRefresh: vi.fn()
    }, changes)
    return Object.assign(app, {
        showView: (name: string) => views.showView.call(app as never, name),
        resetAddTradeForm: () => views.resetAddTradeForm.call(app as never)
    })
}
const ticker = () => document.querySelector<HTMLInputElement>('#ticker')!

beforeEach(() => localStorage.clear())

it('keeps a half-typed trade while another page is open', () => {
    const app = createForm()
    app.showView('add-trade')
    ticker().value = 'XYZ'
    app.showView('dashboard')
    app.showView('add-trade')
    expect(ticker().value).toBe('XYZ')
})

it('starts with an empty form after an edit was left', () => {
    const app = createForm({ currentEditingId: 'T1', currentEditingTrade: { id: 'T1' } })
    ticker().value = 'OLD'
    app.showView('add-trade')
    expect(document.querySelector('#page-title')!.textContent).toBe('Edit Trade')
    app.showView('dashboard')
    app.showView('add-trade')
    expect([ticker().value, app.currentEditingId]).toEqual(['', null])
})

it('asks before a started trade is replaced, and only then', () => {
    const app = createForm()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const mayReplace = () => views.discardTradeDraft.call(app as never)
    app.showView('add-trade')
    expect(mayReplace()).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    ticker().value = 'XYZ'
    expect([mayReplace(), ticker().value]).toEqual([false, 'XYZ'])
    expect([mayReplace(), ticker().value]).toEqual([true, ''])
    confirm.mockRestore()
})
