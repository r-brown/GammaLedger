// @vitest-environment jsdom
// The Dividends card of the position panel.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderDividendCard } from '../../src/ui/position-detail/dividends'
import { buildPanelSkeleton } from '../../src/ui/position-detail/panel'
import { createContext } from './helpers/context'

const context = createContext({ quotes: { TST: 41 } })
const editTrade = vi.fn()
const shares = (orderType: string, premium: number, executionDate: string, id = 'L1') =>
    ({ id, orderType, type: 'STOCK', quantity: 100, multiplier: 1, strike: null, premium, fees: 0, executionDate, expirationDate: '' })
// Bought 100 at 40.
const legs = [shares('BTO', 40, '2026-03-20')]
const dividends = [{ date: '2026-09-10', amount: 22 }, { date: '2026-12-10', amount: 24 }, { date: '2026-12-10', amount: -3.6 }]

beforeEach(() => { document.body.innerHTML = ''; editTrade.mockClear() })

const card = (extra: object) => {
    const root = document.body.appendChild(document.createElement('div'))
    renderDividendCard(root, { ...context, editTrade } as never, context.enrichTradeData({ id: 'T', ticker: 'TST', strategy: 'Long Stock', legs, ...extra }))
    return root
}
const bodyRows = (root: HTMLElement) => [...root.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent))

describe('the Dividends card', () => {
    it('shows totals and the percent on the share cost', () => {
        const text = card({ dividends }).textContent
        // 22 + 24 = 46 paid, 3.60 held back, 42.40 on a cost of 4000.
        for (const part of ['Net received+$42.40', 'Gross$46.00', 'Tax withheld\u2212$3.60', 'Net on current share cost1.06%']) expect(text).toContain(part)
    })
    it('lists the newest payment first, with the total so far', () => {
        expect(bodyRows(card({ dividends }))).toEqual([
            ['Dec 10, 2026', '$0.24', '$24.00', '\u2212$3.60', '+$20.40', '$42.40'],
            ['Sep 10, 2026', '$0.22', '$22.00', '—', '+$22.00', '$22.00']
        ])
    })
    it('splits the cost per share', () => {
        const text = card({ dividends }).textContent
        // (4000 - 42.40) / 100 = 39.576.
        for (const part of ['Paid for shares$40.00', 'Option premium$0.00', 'Dividends, net\u2212$0.42', 'Effective cost$39.58']) expect(text).toContain(part)
    })
    it('counts fractions of a share', () => {
        const bought = (quantity: number) => [{ ...shares('BTO', 100, '2026-03-20'), quantity }]
        const root = card({ legs: bought(1.5), dividends: [{ date: '2026-06-01', amount: 1.5 }] })
        // 1.5 shares at 100 cost 150; 1.50 on them is 1.00 a share and 1%.
        expect(bodyRows(root)[0][1]).toBe('$1.00')
        for (const part of ['Paid for shares$100.00', 'Dividends, net\u2212$1.00', 'Effective cost$99.00', 'Net on current share cost1.00%']) expect(root.textContent).toContain(part)
        // 0.40 on 0.4 shares.
        expect(card({ legs: bought(0.4), dividends: [{ date: '2026-06-01', amount: 0.4 }] }).textContent).toContain('Paid for shares$100.00')
    })
    it('draws a bar per payment with the figures in words', () => {
        const root = card({ dividends })
        expect(root.querySelectorAll('.pdp-dividends__bar')).toHaveLength(2)
        expect(root.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Net dividend per payment: Sep 10, 2026 +$22.00, Dec 10, 2026 +$20.40')
        // Heights relative to the largest payment, 24: 20.40 net and 3.60 tax above it.
        const [, last] = root.querySelectorAll<HTMLElement>('.pdp-dividends__bar')
        expect([...last.querySelectorAll<HTMLElement>('span')].map(part => part.style.height)).toEqual(['15%', '85%'])
    })
    it('drops the cents under a bar from a thousand up, and nowhere else', () => {
        const root = card({ dividends: [{ date: '2026-09-10', amount: 880 }, { date: '2026-12-10', amount: 1122 }] })
        expect([...root.querySelectorAll('.pdp-dividends__net')].map(label => label.textContent)).toEqual(['+$880.00', '+$1,122'])
        expect(root.querySelector('[role="img"]')!.getAttribute('aria-label')).toContain('+$1,122.00')
        expect(bodyRows(root)[0]).toContain('+$1,122.00')
    })
    it('names the two parts of a bar', () => {
        expect([...card({ dividends }).querySelectorAll('.pdp-dividends__legend span')].map(part => part.textContent)).toEqual(['Net', 'Tax withheld'])
    })
    it('draws no chart for one payment, or when money was taken out as gross', () => {
        expect(card({ dividends: [dividends[0]] }).querySelector('[role="img"]')).toBeNull()
        const short = [shares('STO', 40, '2026-03-20')]
        expect(card({ legs: short, dividends: [{ date: '2026-09-10', amount: -22 }, { date: '2026-12-10', amount: -24 }] }).querySelector('[role="img"]')).toBeNull()
    })
    it('draws the last twelve payments only', () => {
        const monthly = Array.from({ length: 14 }, (_, index) => ({ date: `2026-${String(index % 12 + 1).padStart(2, '0')}-0${index < 12 ? 1 : 2}`, amount: 2 }))
        const root = card({ dividends: monthly })
        expect(root.querySelectorAll('.pdp-dividends__bar')).toHaveLength(12)
        expect(bodyRows(root)).toHaveLength(14)
    })
    it('opens the trade from its button, on the blank dividend row', () => {
        document.body.innerHTML = '<div id="trade-dividends-container"><table><tbody id="trade-dividends-rows"></tbody></table></div>'
        editTrade.mockImplementationOnce(function (this: { currentEditingId?: unknown }, id: unknown) { this.currentEditingId = id })
        card({ dividends }).querySelector('button')!.click()
        expect(editTrade).toHaveBeenCalledWith('T')
        expect(document.querySelectorAll('.trade-dividend')).toHaveLength(1)
    })
    it('leaves the form alone when the trade was not opened', () => {
        document.body.innerHTML = '<div id="trade-dividends-container"><table><tbody id="trade-dividends-rows"></tbody></table></div>'
        card({ dividends }).querySelector('button')!.click()
        expect(document.querySelectorAll('.trade-dividend')).toHaveLength(0)
    })
    it('draws the cost lines only while no line goes the other way', () => {
        expect(card({ dividends }).querySelectorAll('.pdp-dividends__step-bar')).toHaveLength(4)
        const tax = card({ dividends: [{ date: '2026-12-10', amount: -5 }] })
        expect(tax.textContent).toContain('Dividends, net+$0.05')
        expect(tax.querySelectorAll('.pdp-dividends__step-bar')).toHaveLength(0)
    })
    it('is not there without dividends', () => {
        expect(card({}).isConnected).toBe(false)
    })
    it('has no cost lines once the shares are sold', () => {
        const root = card({ dividends, legs: [...legs, shares('STC', 42, '2026-12-15', 'L2')] })
        expect(root.textContent).toContain('Net received+$42.40')
        expect(root.textContent).not.toContain('Cost per share')
        expect(root.textContent).not.toContain('current share cost')
    })
    it('sits under the position, only beside a trade breakdown', () => {
        const roles = (tradeBreakdown: boolean) => [...buildPanelSkeleton('TST', { tradeBreakdown }).children].map(part => (part as HTMLElement).dataset.role)
        expect(roles(true).slice(1, 3)).toEqual(['position', 'dividends'])
        expect(roles(false)).not.toContain('dividends')
    })
})
