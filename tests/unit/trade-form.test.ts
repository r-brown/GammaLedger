// @vitest-environment jsdom
// The trade form: the strategy field with search, and the line with the figures of the typed legs.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupStrategyCombobox, showStrategyName } from '../../src/ui/strategy-combobox'
import { refreshTradeForm, setupTradeFigures, updateTradeFigures } from '../../src/ui/trade-figures'
import { createContext, type TestContext } from './helpers/context'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const key = (name: string) => $('strategy-search').dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))

describe('the strategy field', () => {
    const changed = vi.fn()
    const input = () => $<HTMLInputElement>('strategy-search')
    const select = () => $<HTMLSelectElement>('strategy')
    const listed = () => [...document.querySelectorAll('[role="option"]')].map(option => option.textContent)
    const type = (text: string) => { input().value = text; input().dispatchEvent(new Event('input', { bubbles: true })) }

    beforeEach(() => {
        changed.mockClear()
        document.body.innerHTML = `
            <input id="strategy-search"><div id="strategy-options" role="listbox" hidden></div>
            <select id="strategy"><option value="">Select</option>
                <optgroup id="strategy-last-used" label="Last used"><option>Wheel</option></optgroup>
                <optgroup label="Income"><option>Covered Call</option><option>Wheel</option></optgroup>
                <optgroup label="Spreads"><option>Bear Call Spread</option><option>Bull Put Spread</option></optgroup>
            </select>`
        select().addEventListener('change', changed)
        setupStrategyCombobox()
    })

    it('finds a strategy by parts of its name, and Enter picks it', () => {
        type('call spr')
        expect(listed()).toEqual(['Bear Call Spread'])
        key('Enter')
        expect([select().value, input().value, $('strategy-options').hidden]).toEqual(['Bear Call Spread', 'Bear Call Spread', true])
        expect(changed).toHaveBeenCalledOnce()
    })

    it('lists each strategy once in a search, and the last used ones first without one', () => {
        type('wheel')
        expect(listed()).toEqual(['Wheel'])
        key('Escape')
        input().click()
        expect(listed()).toEqual(['Wheel', 'Covered Call', 'Wheel', 'Bear Call Spread', 'Bull Put Spread'])
    })

    it('can be used with the arrow keys and the mouse', () => {
        key('ArrowDown')
        key('ArrowDown')
        key('ArrowUp')
        expect(input().getAttribute('aria-activedescendant')).toBe('strategy-options-4')
        key('Enter')
        expect(select().value).toBe('Bull Put Spread')
        input().click()
        document.querySelectorAll<HTMLElement>('[role="option"]')[1].click()
        expect(select().value).toBe('Covered Call')
    })

    it('goes back to the chosen strategy when the text is none', () => {
        select().value = 'Wheel'
        showStrategyName()
        type('nothing like this')
        expect($('strategy-options').textContent).toBe('No strategy with this name')
        key('Enter')
        input().dispatchEvent(new Event('blur'))
        expect([input().value, select().value]).toEqual(['Wheel', 'Wheel'])
        expect(changed).not.toHaveBeenCalled()
    })
})

describe('the figures of the typed legs', () => {
    let context: TestContext
    const line = () => $('trade-figures').textContent!.replace(/\s+/g, ' ')
    const row = (values: Record<string, string>) => `<div class="trade-leg">${Object.entries({ quantity: '1', multiplier: '100', executionDate: '2026-12-01', ...values })
        .map(([name, value]) => `<input data-leg-field="${name}" value="${value}">`).join('')}</div>`
    const show = (...legs: Record<string, string>[]) => {
        $('trade-legs-container').innerHTML = legs.map(row).join('')
        updateTradeFigures.call(context as never)
        return line()
    }
    const option = (orderType: string, type: string, strike: string, premium: string, more = {}) =>
        ({ orderType, type, strike, premium, expirationDate: '2027-02-19', fees: '0', ...more })

    beforeEach(() => {
        context = createContext()
        document.body.innerHTML = `<form id="add-trade-form"><input id="ticker" value="XYZ"><input id="strategy" value="Bull Put Spread">
            <div id="trade-legs-container"></div></form><p id="trade-figures"></p>`
    })

    it('shows the credit, the risk and the break-even of a spread', () => {
        // 250 - 100 = 150 credit; 500 - 150 = 350 at risk; 50 - 1.50 = 48.50.
        expect(show(option('STO', 'PUT', '50', '2.5'), option('BTO', 'PUT', '45', '1')))
            .toBe('Net credit $150.00Max risk $350.00Break-even $48.50')
    })

    it('shows both break-evens of a debit trade', () => {
        // 200 + 300 = 500 paid for a straddle at 50: 45 and 55.
        $<HTMLInputElement>('strategy').value = 'Long Straddle'
        expect(show(option('BTO', 'PUT', '50', '2'), option('BTO', 'CALL', '50', '3')))
            .toBe('Net debit $500.00Max risk $500.00Break-even $45.00 and $55.00')
    })

    it('shows the result once everything is closed', () => {
        // 200 - 50 - 2 x 1 fees = 148.
        expect(show(option('STO', 'PUT', '50', '2', { fees: '1' }), option('BTC', 'PUT', '50', '0.5', { fees: '1', executionDate: '2026-12-10' })))
            .toBe('Result $148.00')
    })

    it('says what is missing', () => {
        expect(show({ type: 'PUT', orderType: 'STO' })).toMatch(/once the legs are filled in/)
        expect(show(option('STO', 'PUT', '50', ''), option('BTO', 'PUT', '', '', { quantity: '', executionDate: '' })))
            .toBe('Leg 1 needs a premium. Leg 2 needs a quantity, a strike, a premium and a trade date.')
        expect(show({ type: 'STOCK', orderType: 'BTO', premium: '' }, option('STO', 'CALL', '55', '1'))).toBe('Leg 1 needs a price per share.')
    })

    it('follows the form', async () => {
        setupTradeFigures.call(context as never)
        show(option('STO', 'PUT', '50', '2'))
        const premium = document.querySelector<HTMLInputElement>('[data-leg-field="premium"]')!
        premium.value = '3'
        premium.dispatchEvent(new Event('input', { bubbles: true }))
        expect(line()).toContain('Net credit $300.00')
        premium.value = '4'
        refreshTradeForm.call(context as never)
        await Promise.resolve()
        expect(line()).toContain('Net credit $400.00')
    })
})
