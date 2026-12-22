import { afterEach, describe, expect, test, vi } from 'vitest'
import { isFiniteRisk, toRiskValue } from '@trades/risk'
import { createContext } from './helpers/context'
import { FakeElement, installFakeDom } from './helpers/dom'
import { leg, shares, trade } from './helpers/legs'

const NOW = createContext()
const enrich = (strategy: string, legs: Parameters<typeof trade>[1], extra = {}) => NOW.enrichTradeData(trade(strategy, legs, extra))
/** Tooltip text without markup. */
const tooltip = (input: unknown, metric = 'maxRisk') => (NOW.buildFormulaTooltipContent(input, metric) ?? '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

test('risk as amount or as unlimited', () => {
    expect([toRiskValue(500), toRiskValue(Number.POSITIVE_INFINITY)].map(isFiniteRisk)).toEqual([true, false])
})

describe('max risk explanation', () => {
    const spread = [leg('STO', 'PUT', 100, 2), leg('BTO', 'PUT', 95, 1)]
    test('open spread: 100 received, at worst 500 owed', () => {
        const text = tooltip(enrich('Bull Put Spread', spread))
        expect(text).toContain('Net cash received for what is open|$100.00')
        expect(text).toContain('Lowest value at expiration|-$500.00')
        expect(text).toContain('Max Risk (Result)|$400.00')
        expect(text).toContain('Defined-risk bullish spread.')
    })
    test('uncovered call', () => {
        const text = tooltip(enrich('Short Call', [leg('STO', 'CALL', 100, 2)]))
        expect(text).toContain('no limit as the stock rises')
        expect(text).toContain('∞ (Unlimited)')
    })
    test('your own limit replaces the formula', () => {
        const text = tooltip(enrich('Short Call', [leg('STO', 'CALL', 100, 2)], { maxRiskOverride: 750 }))
        expect(text).toContain('Set by you on this trade.')
        expect(text).toContain('Max Risk (Result)|$750.00')
        expect(text).not.toContain('Lowest value')
    })
    test('finished trades, with and without a roll', () => {
        const close = [leg('BTC', 'PUT', 100, 1, 1, undefined, '2026-12-10'), leg('STC', 'PUT', 95, 0.5, 1, undefined, '2026-12-10')]
        expect(tooltip(enrich('Bull Put Spread', [...spread, ...close]))).toContain('Finished: the most it could have lost')
        const rolled = [leg('STO', 'PUT', 100, 2, 1, '2027-01-15'), leg('BTC', 'PUT', 100, 3, 1, '2027-01-15', '2026-12-10'),
            leg('STO', 'PUT', 100, 4, 1, '2027-02-19', '2026-12-10'), leg('BTC', 'PUT', 100, 1, 1, '2027-02-19', '2026-12-18')]
        expect(tooltip(enrich('Cash-Secured Put', rolled))).toContain('Finished, and adjusted after entry')
    })
    test('without legs only the result is shown', () => {
        expect(tooltip({ strategy: 'Unknown', maxRisk: undefined, legs: [] })).toContain('Max Risk (Result)|$0.00')
    })
    test('names are escaped', () => {
        expect(NOW.buildFormulaTooltipContent({ strategy: '<img src=x>', legs: [] }, 'maxRisk')).not.toContain('<img')
    })
})

test('P&L explanation', () => {
    const open = tooltip(enrich('Long Put', [leg('BTO', 'PUT', 100, 2, 1, undefined, undefined, { fees: 1 })]), 'pl')
    expect(open).toContain('currently open')
    expect(open).toContain('Total Debits|$200.00')
    expect(open).toContain('Fees|$1.00')
    expect(open).toContain('P&amp;L (Result)|$-201.00')
    expect(tooltip(enrich('Long Put', [leg('BTO', 'PUT', 100, 2), leg('STC', 'PUT', 100, 3)]), 'pl')).not.toContain('currently open')
    expect(NOW.buildPLVariables({ pl: 'x' }, {})).toEqual([])
    expect([NOW.buildFormulaTooltipContent(null, 'pl'), NOW.buildFormulaTooltipContent({}, 'dte')]).toEqual([null, null])
})

test.each([[95, '95'], [97.5, '97.50'], [1252.5, '1252.50'], [4000, '4000'], ['x', '—']])('strike %s is written %s', (value, text) => {
    expect(NOW.formatStrikeValue(value)).toBe(text)
})

describe('strikes of a trade', () => {
    test.each([
        ['iron condor', [leg('BTO', 'PUT', 90, 1), leg('STO', 'PUT', 95, 2), leg('STO', 'CALL', 105, 2), leg('BTO', 'CALL', 110, 1)], 'C105/110 · P90/95', 95, 105],
        ['long call', [leg('BTO', 'CALL', 97.5, 2)], 'C97.50', 97.5, 97.5],
        ['rolled put', [leg('STO', 'PUT', 100, 2), leg('BTC', 'PUT', 100, 1, 1, undefined, '2026-12-10'), leg('STO', 'PUT', 95, 2, 1, undefined, '2026-12-10')], 'P95', 95, 95],
        ['closing leg only', [leg('BTC', 'PUT', 90, 1)], 'P90', 90, 90],
        ['sold shares', [shares('STC', 10, 100)], '100 sh', null, null],
        ['no shares left', [shares('BTO', 10, 0)], '—', null, null],
        ['no legs', [], '—', null, null]
    ])('%s', (_, legs, display, primary, active) => {
        const result = NOW.summarizeLegs(legs)
        expect(NOW.buildStrikeDisplay({ legs })).toBe(display)
        expect(NOW.derivePrimaryStrike(result)).toBe(primary)
        expect(NOW.getActiveStrikeForDisplay(result)).toBe(active)
    })
    test('without a summary there is no strike', () => {
        expect([NOW.derivePrimaryStrike(null), NOW.getActiveStrikeForDisplay(null)]).toEqual([null, null])
    })
})

describe('info icon', () => {
    const icon = (metric = 'maxRisk') => {
        const body = installFakeDom()
        const wrapper = NOW.createFormulaIcon(enrich('Long Put', [leg('BTO', 'PUT', 100, 2)]), metric) as FakeElement | null
        return { body, wrapper, button: wrapper?.children[0] as FakeElement, tip: body.children[0] }
    }
    const visible = (tip: FakeElement) => tip.classes.has('is-visible')

    test('opens on hover and closes shortly after leaving, not while the pointer is on the text', () => {
        vi.useFakeTimers()
        const { wrapper, tip } = icon()
        wrapper!.fire('mouseenter')
        expect(visible(tip)).toBe(true)
        wrapper!.fire('mouseleave'); tip.fire('mouseenter'); vi.advanceTimersByTime(500)
        expect(visible(tip)).toBe(true)
        tip.fire('mouseleave'); vi.advanceTimersByTime(500)
        expect(visible(tip)).toBe(false)
    })
    test('a click keeps it open until Escape', () => {
        vi.useFakeTimers()
        const { wrapper, button, tip } = icon('pl')
        button.fire('click'); wrapper!.fire('mouseleave'); vi.advanceTimersByTime(500); button.fire('keydown', { key: 'a' })
        expect(visible(tip)).toBe(true)
        button.fire('keydown', { key: 'Escape' })
        expect(visible(tip)).toBe(false)
    })
    test('is linked to its text for screen readers', () => {
        const { wrapper, button, tip } = icon()
        expect(button.attributes).toEqual({ 'aria-label': 'View max risk calculation', 'aria-describedby': tip.id })
        expect(wrapper!.dataset.tooltipId).toBe(tip.id)
    })
    test('nothing to explain, no icon', () => {
        expect(icon('dte').wrapper).toBeNull()
    })

    test.each([
        ['above', { top: 300, left: 500 }, '188px', '410px'], ['below when there is no room above', { top: 50, left: 500 }, '82px', '410px'],
        ['kept inside on the left', { top: 300, left: 0 }, '188px', '10px'], ['kept inside on the right', { top: 300, left: 980 }, '188px', '790px']
    ])('placed %s', (_, at, top, left) => {
        installFakeDom()
        const [wrapper, tip] = [new FakeElement(), new FakeElement()]
        wrapper.rect = { ...at, bottom: at.top + 20, width: 20, height: 20 }
        tip.rect = { top: 0, bottom: 0, left: 0, width: 200, height: 100 }
        NOW.positionFormulaTooltip(wrapper, tip)
        expect(tip.style).toEqual({ top, left })
        expect(() => NOW.positionFormulaTooltip(null, tip)).not.toThrow()
    })
})
