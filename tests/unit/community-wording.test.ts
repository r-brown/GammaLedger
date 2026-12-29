// @vitest-environment jsdom
// The words of a shared item, how they are broken into lines, and the rules that name a step.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createItemCanvas } from '../../src/ui/community/item-image'
import type { SharedTrade } from '../../src/community/shared-item'
import { dayText, shortenSteps, wordingOf } from '../../src/community/wording'
import { contractOf, isShort, legEvent } from '../../src/trades/leg-events'
import { drawFittedText, wrapText } from '../../src/utils/canvas'

const trade = (changes: Partial<SharedTrade>): SharedTrade => ({ kind: 'trade', version: 1, state: 'Closed', steps: [], ...changes })
const facts = (changes: Partial<SharedTrade>) => wordingOf(trade(changes)).facts
afterEach(() => { vi.restoreAllMocks() })

describe('the words of a trade', () => {
    it('give a loss a sign, and zero none', () => {
        expect(facts({ returnPct: -4.5, profit: { amount: -1234.5, soFar: false } })).toEqual([
            { label: 'Return on the most capital at risk', value: '−4.5%', tone: 'loss' },
            { label: 'Profit or loss', value: '−$1,234.50', tone: 'loss' }
        ])
        expect(facts({ returnPct: 0 })).toEqual([{ label: 'Return on the most capital at risk', value: '0%' }])
    })
    it('tell a day from days, and a finished trade from a running one', () => {
        expect(wordingOf(trade({ daysHeld: 1 })).subtitle).toBe('Closed · held 1 day')
        expect(wordingOf(trade({ daysHeld: 0 })).subtitle).toBe('Closed · held 0 days')
        expect(wordingOf(trade({ state: 'Assigned', daysHeld: 3 })).subtitle).toBe('Assigned · day 3')
        expect(wordingOf(trade({ state: 'Partly closed', daysHeld: 3 })).subtitle).toBe('Partly closed · day 3')
    })
    it('name calls, and work without a ticker, a comment or a date', () => {
        const { title, steps, said } = wordingOf(trade({ steps: [{ what: 'Opened', legs: [
            { action: 'Bought', type: 'call', strike: 27.5 }, { action: 'Sold', type: 'shares', quantity: 0.5 }, { action: 'Sold', type: 'cash settlement' }
        ] }] }))
        expect([title, said]).toEqual(['Options trade', undefined])
        expect(steps).toEqual([{ heading: 'Opened', lines: ['Bought 27.5C', 'Sold 0.5 shares', 'Sold cash settlement'] }])
        expect(dayText('not a date')).toBe('')
    })
    it('say how many steps are left out', () => {
        const steps = ['a', 'b', 'c'].map(heading => ({ heading, lines: [] }))
        expect(shortenSteps(steps, 3)).toBe(steps)
        expect(shortenSteps(steps, 2).map(step => step.heading)).toEqual(['a', '… 1 step left out', 'c'])
        expect(shortenSteps(steps, 1).map(step => step.heading)).toEqual(['a', '… 2 steps left out'])
    })
    it('of an idea name the direction of the target, and do without a thesis', () => {
        expect(wordingOf({ kind: 'idea', version: 1, ticker: 'SOFI', view: 'bearish', target: { price: 30, direction: 'up' } }))
            .toEqual({ title: 'SOFI · Bearish', subtitle: 'Idea', steps: [], facts: [{ label: 'Target price', value: 'rises to $30.00' }] })
    })
})

describe('drawing', () => {
    /** Every character is 10 wide, at any size. */
    const pen = () => ({ font: '', fillStyle: '', textAlign: '', fillText: vi.fn(), measureText: (text: string) => ({ width: text.length * 10 }) })
    it('breaks lines at spaces, keeps line breaks, and cuts a word that is too long', () => {
        const wrap = (text: string) => wrapText(pen() as never, text, 50)
        expect(wrap('one two three')).toEqual(['one', 'two', 'three'])
        expect(wrap('a b c d')).toEqual(['a b c', 'd'])
        expect(wrap('a\n\nb')).toEqual(['a', '', 'b'])
        expect(wrap('ab 1234567890')).toEqual(['ab', '12345', '67890'])
    })
    it('makes a long line smaller, but not smaller than readable', () => {
        const context = pen()
        drawFittedText(context as never, 'much too long', 0, 0, 50, { weight: 600, size: 30, color: '#fff', align: 'right' })
        expect(context.font).toContain('600 22px')
        expect(context.textAlign).toBe('right')
    })
    it('says so when the browser cannot draw', () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
        expect(() => createItemCanvas(trade({}))).toThrow('unavailable')
    })
})

describe('what a day of legs did', () => {
    const put = (orderType: string, strike = 50, expirationDate = '2027-01-15') => ({ type: 'PUT', orderType, strike, expirationDate })
    it.each([
        ['opened', [put('STO')]], ['closed', [put('BTC')]], ['opened and closed', [put('STO'), put('BTC')]],
        ['rolled', [put('BTC'), put('STO', 48)]], ['rolled', [put('BTC'), put('STO', 50, '2027-02-19')]],
        // Closing a short put and buying another is no roll: the position changed sides.
        ['opened and closed', [put('BTC'), put('BTO', 48)]],
        ['opened and closed', [put('BTC'), { ...put('STO', 48), type: 'CALL' }]]
    ])('%s', (event, legs) => {
        expect(legEvent(legs, false)).toBe(event)
        expect(legEvent(legs, true)).toBe('assigned')
    })
    it('can be told of legs that are not filled in yet', () => {
        expect(legEvent([{}], false)).toBe('closed')
        expect(contractOf({})).toBe('')
        expect(contractOf({ type: 'STOCK' })).toBe('STOCK')
        expect(isShort({ orderType: null })).toBe(true)
    })
})

it('shortens every month to three letters', () => {
    expect(dayText('2026-09-18')).toBe('18 Sep 2026')
    expect(dayText('2026-06-05')).toBe('5 Jun 2026')
})
