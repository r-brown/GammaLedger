// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as legForm from '../../src/trades/leg-form'
import * as legLines from '../../src/trades/leg-lines'
import { createContext, type TestContext } from './helpers/context'

type Leg = Record<string, unknown>
let app: TestContext & Record<string, any>
const container = () => document.getElementById('trade-legs-container')!
const rows = () => Array.from(container().querySelectorAll<HTMLElement>('.trade-leg'))
const field = (row: HTMLElement, name: string) => row.querySelector<HTMLInputElement>(`[data-leg-field="${name}"]`)!
const line = (row: HTMLElement) => row.querySelector<HTMLButtonElement>('.trade-leg__line')!
const text = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim()
const isOpen = (row: HTMLElement) => !row.querySelector<HTMLElement>('.trade-leg__editor')!.hidden
const press = (row: HTMLElement, name: string) => Array.from(row.querySelectorAll('button')).find(button => text(button) === name)!.click()
const days = () => Array.from(container().querySelectorAll('.trade-legs-day'), text)
function type(row: HTMLElement, name: string, value: string) {
    field(row, name).value = value
    field(row, name).dispatchEvent(new Event('input', { bubbles: true }))
}

const put = (orderType: string, strike: number, expirationDate: string, premium: number, executionDate: string, more: Leg = {}): Leg => ({
    id: `${orderType}-${strike}-${executionDate}`, orderType, type: 'PUT', quantity: 1, multiplier: 100, strike, expirationDate, premium, executionDate,
    fees: orderType[2] === 'O' ? 0.8 : 1.05, underlyingPrice: null, ...more
})
/** A short put rolled twice, stored newest first. */
const rolled = () => [
    put('BTC', 48, '2026-06-18', 2.1, '2026-06-04'), put('STO', 47, '2026-07-17', 2.6, '2026-06-04'),
    put('STO', 50, '2026-05-15', 1.2, '2026-04-14'),
    put('BTC', 50, '2026-05-15', 0.45, '2026-05-04'), put('STO', 48, '2026-06-18', 1.35, '2026-05-04')
]

beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    document.body.innerHTML = '<input id="ticker" value="XYZ"><div id="trade-legs-container"></div>'
    app = createContext() as typeof app
    for (const module of [legForm, legLines]) for (const [name, value] of Object.entries(module)) {
        if (typeof value === 'function' && !(name in app)) app[name] = (value as (...args: unknown[]) => unknown).bind(app)
    }
    Object.assign(app, { currentView: 'add-trade', showNotification: vi.fn(), getDefaultFeeForQuantity: () => null, refreshTradeForm: vi.fn(), finnhub: null })
    Object.defineProperty(app, 'currentDate', { value: new Date(2026, 11, 24), configurable: true })
})

describe('the lines', () => {
    it('are sorted by day, with what happened and the cash of the day', () => {
        app.renderLegForms(rolled())
        // 120 - 0.80; -45 - 1.05 + 135 - 0.80; -210 - 1.05 + 260 - 0.80
        expect(days()).toEqual(['Apr 14, opened +$119.20', 'May 4, rolled +$88.15', 'Jun 4, rolled +$48.15'])
        expect(rows().map(row => text(line(row)))).toEqual([
            'Leg 1 Sell to open 1 × $50 Put, May 15 at $1.20 Apr 14 +$119.20',
            'Leg 2 Buy to close 1 × $50 Put, May 15 at $0.45 May 4 −$46.05',
            'Leg 3 Sell to open 1 × $48 Put, Jun 18 at $1.35 May 4 +$134.20',
            'Leg 4 Buy to close 1 × $48 Put, Jun 18 at $2.10 Jun 4 −$211.05',
            'Leg 5 Sell to open 1 × $47 Put, Jul 17 at $2.60 Jun 4 +$259.20'
        ])
        expect(rows().some(isOpen)).toBe(false)
    })

    it('are saved in the order the legs had', () => {
        app.renderLegForms(rolled())
        expect(app.collectLegsFromForm()!.map((leg: Leg) => leg.id)).toEqual(rolled().map(leg => leg.id))
    })

    it('name the year when it is not this one', () => {
        app.renderLegForms([put('STO', 50, '2027-01-15', 1.2, '2025-12-30')])
        expect(days()).toEqual(['Dec 30, 2025, opened +$119.20'])
        expect(text(line(rows()[0]))).toContain('Put, Jan 15, 2027')
    })

    it('show shares and settlements without a strike', () => {
        app.renderLegForms([{ ...put('BTO', 0, '', 50, '2026-06-04'), type: 'STOCK', quantity: 100, multiplier: 1, fees: 0 },
            { ...put('BTC', 0, '', 4, '2026-06-04'), type: 'CASH', fees: 0 }])
        expect(text(line(rows()[0]))).toBe('Leg 1 Buy to open 100 × Stock at $50.00 Jun 4 −$5,000.00')
        expect(text(line(rows()[1]))).toBe('Leg 2 Buy to close 1 × Cash settlement at $4.00 Jun 4 −$400.00')
    })
})

describe('what happened on a day', () => {
    const event = (...legs: Leg[]) => { app.renderLegForms(legs); return days()[0].replace(/ [+−$].*/, '') }
    const day = '2026-06-04', may = '2026-05-15', june = '2026-06-18'
    it.each([
        ['closed', [put('BTC', 50, may, 1, day)]],
        ['opened', [put('STO', 50, may, 1, day), put('BTO', 45, may, 1, day)]],
        ['opened and closed', [put('STO', 50, may, 1, day), put('BTC', 50, may, 1, day)]],
        ['opened and closed', [put('BTC', 50, may, 1, day), put('BTO', 48, june, 1, day)]],
        ['rolled', [put('STC', 50, may, 1, day), put('BTO', 50, june, 1, day)]],
        ['assigned', [put('BTC', 50, may, 0, day, { isAssignment: true }), { ...put('BTO', 0, '', 50, day), type: 'STOCK' }]]
    ])('is %s', (name, legs) => expect(event(...legs)).toBe(`Jun 4, ${name}`))
})

describe('editing', () => {
    it('opens several lines at a time, and closes each with Done', () => {
        app.renderLegForms(rolled())
        line(rows()[0]).click()
        line(rows()[4]).focus()
        line(rows()[4]).click()
        expect(rows().map(isOpen)).toEqual([true, false, false, false, true])
        expect(line(rows()[4]).getAttribute('aria-expanded')).toBe('true')
        expect(document.activeElement).toBe(line(rows()[4]))
        press(rows()[4], 'Done')
        expect(rows().map(isOpen)).toEqual([true, false, false, false, false])
        expect(document.activeElement).toBe(line(rows()[4]))
    })

    it('has the trade date before the quantity', () => {
        app.renderLegForms([])
        const names = Array.from(rows()[0].querySelectorAll<HTMLElement>('[data-leg-field]'), element => element.dataset.legField)
        expect(names.slice(0, 3)).toEqual(['orderType', 'executionDate', 'quantity'])
    })

    it('changes the order type with the two toggles', () => {
        app.renderLegForms([put('STO', 50, '2026-05-15', 1.2, '2026-04-14')])
        const changed = vi.fn()
        container().addEventListener('change', changed)
        press(rows()[0], 'Buy')
        expect(field(rows()[0], 'orderType').value).toBe('BTO')
        press(rows()[0], 'Close')
        expect(field(rows()[0], 'orderType').value).toBe('BTC')
        expect(changed).toHaveBeenCalledTimes(2)
        expect(text(line(rows()[0]))).toContain('Buy to close')
        expect(Array.from(rows()[0].querySelectorAll('[aria-pressed="true"]'), text)).toEqual(['Buy', 'Close'])
    })

    it('updates the line and the day while typing, and moves the line only when done', () => {
        app.renderLegForms(rolled())
        const last = rows()[4]
        line(last).click()
        type(last, 'premium', '3.1')
        expect(text(line(last))).toContain('at $3.10 Jun 4 +$309.20')
        expect(days()[2]).toBe('Jun 4, rolled +$98.15')
        type(last, 'executionDate', '2026-04-01')
        expect(rows()[4]).toBe(last)
        press(last, 'Done')
        expect(rows()[0]).toBe(last)
        expect(days()[0]).toBe('Apr 1, opened +$309.20')
    })

    it('keeps a new leg open until it is filled in, without a price or a day', () => {
        app.renderLegForms([])
        expect(isOpen(rows()[0])).toBe(true)
        expect(days()).toEqual([])
        expect(text(line(rows()[0]))).toBe('Leg 1 Buy to open 1 × Call No date No price yet')
        app.renderLegForms([put('STO', 50, '2026-05-15', 1.2, '2026-04-14')])
        app.addLegFormRow()
        expect(days()).toEqual(['Apr 14, opened +$119.20', 'No trade date yet'])
        expect(rows().map(isOpen)).toEqual([false, true])
    })

    it('copies a leg as a new one', () => {
        app.renderLegForms([put('STO', 50, '2026-05-15', 1.2, '2026-04-14', { executionTimestamp: '2026-04-14T15:00:00Z', importSource: 'x' })])
        press(rows()[0], 'Copy')
        expect(rows().map(isOpen)).toEqual([false, true])
        const [first, copy] = app.collectLegsFromForm()!
        expect(copy.id).not.toBe(first.id)
        expect(copy).toMatchObject({ orderType: 'STO', strike: 50, premium: 1.2, fees: 0.8, executionDate: '2026-04-14' })
        expect(copy.executionTimestamp ?? copy.importSource).toBeUndefined()
    })

    it('opens a leg that cannot be saved', () => {
        app.renderLegForms([put('STO', 50, '2026-05-15', 1.2, '2026-04-14', { quantity: 0 })])
        press(rows()[0], 'Done')
        expect(isOpen(rows()[0])).toBe(false)
        expect(app.collectLegsFromForm()).toBeNull()
        expect(isOpen(rows()[0])).toBe(true)
    })

    it('opens a leg the browser rejects', () => {
        app.renderLegForms([put('STO', 50, '2026-05-15', 1.2, '2026-04-14')])
        field(rows()[0], 'premium').dispatchEvent(new Event('invalid'))
        expect(isOpen(rows()[0])).toBe(true)
    })
})

describe('closing a leg', () => {
    const closable = () => rows().map(row => !row.querySelector<HTMLButtonElement>('.trade-leg__close')!.hidden)
    it('is offered only for what is still open', () => {
        app.renderLegForms(rolled())
        expect(closable()).toEqual([false, false, false, false, true])
    })

    it('fills in no more than what is open', () => {
        app.renderLegForms([put('STO', 50, '2026-05-15', 1.2, '2026-04-14', { quantity: 3 }), put('BTC', 50, '2026-05-15', 1, '2026-04-20')])
        press(rows()[0], 'Close leg')
        expect(field(rows()[2], 'quantity').value).toBe('2')
        expect(field(rows()[2], 'orderType').value).toBe('BTC')
        expect(isOpen(rows()[2])).toBe(true)
        expect(closable()).toEqual([false, false, false])
    })
})

describe('the stock price', () => {
    beforeEach(() => Object.assign(app, { finnhub: { apiKey: 'made-up' }, getCurrentPrice: async () => ({ price: 61 }) }))
    it('is empty when it is not known, and is not filled with the price of today', async () => {
        app.renderLegForms([put('STO', 50, '2026-05-15', 1.2, '2026-04-14'), put('BTC', 50, '2026-05-15', 1, '2026-04-20', { underlyingPrice: 0 }),
            put('STO', 50, '2026-05-15', 1.2, '2026-04-21', { underlyingPrice: undefined })])
        await app.autoFillUnderlyingPricesForLegs()
        await Promise.resolve()
        expect(rows().map(row => field(row, 'underlyingPrice').value)).toEqual(['', '', ''])
    })

    it('is filled in for a leg traded today', async () => {
        app.renderLegForms([put('STO', 50, '2027-05-15', 1.2, '2026-12-24')])
        await app.autoFillUnderlyingPricesForLegs()
        expect(field(rows()[0], 'underlyingPrice').value).toBe('61')
    })
})
