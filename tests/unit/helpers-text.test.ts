// @vitest-environment jsdom
// The small helpers every screen uses: numbers, text, links, tables, encryption and consent.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as fmt from '../../src/utils/formatting'
import * as dates from '../../src/utils/dates'
import * as dom from '../../src/utils/dom'
import * as crypto from '../../src/utils/crypto'
import { consentSatisfies } from '../../src/core/consent'
import { EXTERNAL_ANALYTICS_STORAGE_KEY } from '../../src/core/config'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear() })

describe('reading numbers', () => {
    it.each([
        ['1,250.50', 1250.5], ['1.250,50', 1250.5], ['0,65', 0.65], [' 1 000 ', 1000], ['1_000', 1000], ['-3', -3], [7, 7],
        ['', null], ['   ', null], [null, null], [undefined, null], ['abc', null], [NaN, null]
    ])('parseDecimal(%j) is %j', (text, value) => expect(fmt.parseDecimal(text)).toBe(value))

    it.each([['12.9', 12], [5.5, 5], ['', null], [null, null], ['x', null], ['-2', -2]])('parseInteger(%j) is %j', (text, value) => expect(fmt.parseInteger(text)).toBe(value))

    it('uses the default when a negative number is not allowed', () => {
        expect(fmt.parseDecimal('-1', 0, { allowNegative: false })).toBe(0)
        expect(fmt.parseInteger('-1', 0, { allowNegative: false })).toBe(0)
        expect([fmt.parseExitPrice('0'), fmt.parseExitPrice('-1'), fmt.parseExitPrice('')]).toEqual([0, null, null])
    })

    it.each([[0, 0], ['2.5', 2.5], ['', null], [' ', null], [null, null], [Infinity, null], ['x', null], [true, null]])('toFiniteNumber(%j) is %j', (value, result) => expect(fmt.toFiniteNumber(value)).toBe(result))
})

describe('writing numbers', () => {
    it('formats money, with a sign that does not depend on color', () => {
        expect(fmt.formatCurrency(1234.5)).toBe('$1,234.50')
        expect(fmt.formatCurrency(-5, { signed: true, decimals: 0 })).toBe('\u2212$5')
        expect(fmt.formatCurrency(5, { signed: true })).toBe('+$5.00')
        expect(fmt.formatCurrency(1234, { currency: 'EUR', useGrouping: false, decimals: 1 })).toBe('€1234.0')
        expect(fmt.formatCurrency('x')).toBe('—')
    })

    it('formats plain numbers and percent', () => {
        expect(fmt.formatNumber(1234.567)).toBe('1234.57')
        expect(fmt.formatNumber(1234.567, { decimals: 0, useGrouping: true })).toBe('1,235')
        expect(fmt.formatNumber(1234.5, { style: 'currency' })).toBe('$1,234.50')
        expect(fmt.formatNumber(12.345, { style: 'percent', decimals: 1 })).toBe('12.3%')
        expect(fmt.formatNumber(12.345, { style: 'percent' })).toBe('12.35%')
        expect(fmt.formatNumber('x')).toBeNull()
        expect([fmt.formatPercent(12.3), fmt.formatPercent(1234, '', { decimals: 0 }), fmt.formatPercent(Infinity), fmt.formatPercent('x', 'none')]).toEqual(['12.30%', '1,234%', 'Infinite', 'none'])
    })

    it('shortens text and names strategies', () => {
        expect([fmt.sanitizeString(' abc ', 2), fmt.sanitizeString(' abc '), fmt.sanitizeString(null)]).toEqual(['ab', 'abc', ''])
        expect([fmt.getStrategyDisplayName('pmcc'), fmt.getStrategyDisplayName(' Wheel '), fmt.getStrategyDisplayName()]).toEqual(["Poor Man's Covered Call", 'Wheel', ''])
    })
})

describe('dates', () => {
    it('are empty for text that is no date', () => {
        expect([dates.formatDate('x'), dates.formatDateForInput(''), dates.formatDayLabel('x'), dates.formatWeekLabel('x'), dates.getWeekKey('x')]).toEqual(['—', '', '', '', ''])
        expect([dates.getWeekEndingFriday('x'), dates.parseDateValue(' '), dates.parseDateValue('x'), dates.parseDateValue(new Date(NaN)), dates.parseDateValue(null)]).toEqual([null, null, null, null, null])
    })

    it('name the Friday a week ends on; a weekend belongs to the Friday before', () => {
        // 2026-12-18 is a Friday
        const friday = (day: string) => dates.getWeekKey(dates.getWeekEndingFriday(day)!)
        expect(['2026-12-14', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'].map(friday)).toEqual(['2026-12-18', '2026-12-18', '2026-12-18', '2026-12-18', '2026-12-25'])
    })

    it('are written the American way', () => {
        expect([dates.formatDate('2026-12-03'), dates.formatDayLabel('2026-12-03'), dates.formatWeekLabel('2026-12-03'), dates.formatDateForInput('2026-12-03')]).toEqual(['Dec 3, 2026', 'Dec 03, 2026', 'Dec 03, 2026', '2026-12-03'])
        expect(dates.calculateDaysBetween('2026-12-10', '2026-12-03')).toBe(7)
        expect(dates.parseDateValue('2026-12-03')?.toISOString()).toBe('2026-12-03T00:00:00.000Z')
        const day = new Date()
        expect(dates.parseDateValue(day)).toBe(day)
    })
})

describe('text from users and files', () => {
    it('cannot become HTML', () => {
        expect(dom.escapeHTML(`<b a="1">'&`)).toBe('&lt;b a=&quot;1&quot;&gt;&#39;&amp;')
        expect([dom.escapeHTML(null), dom.escapeHtml(5)]).toEqual(['', '5'])
    })

    it('from the AI is shown as Markdown without scripts, images or styles', () => {
        const html = dom.renderMarkdownToHTML('**hi** [a](https://x.y) [b](javascript:alert(1)) <img src=x onerror=alert(1)><script>alert(1)</script>\n\n|a|\n|-|\n|1|')
        expect(html).toContain('<strong>hi</strong>')
        expect(html).toMatch(/<a [^>]*href="https:\/\/x\.y"/)
        expect(html).toContain('rel="noopener noreferrer"')
        expect(html).toContain('<div class="md-table-wrap"><table>')
        expect(html).not.toMatch(/javascript:|onerror|<script|<img/)
        expect(dom.renderMarkdownToHTML()).toBe('')
    })
})

describe('ticker links', () => {
    it('use the address from the settings only when it is a web address', () => {
        expect(dom.generateTickerLink(' brk/b ')).toBe('https://www.investing.com/search/?q=BRK%2FB')
        localStorage.setItem(EXTERNAL_ANALYTICS_STORAGE_KEY, 'https://x.y/{ticker}/chart')
        expect([dom.generateTickerLink('xyz'), dom.generateTickerLink('')]).toEqual(['https://x.y/XYZ/chart', 'https://x.y//chart'])
        localStorage.setItem(EXTERNAL_ANALYTICS_STORAGE_KEY, 'https://x.y/?q=')
        expect(dom.generateTickerLink('xyz')).toBe('https://x.y/?q=XYZ')
        localStorage.setItem(EXTERNAL_ANALYTICS_STORAGE_KEY, 'javascript:alert(1)')
        expect(dom.generateTickerLink('xyz')).toContain('investing.com')
    })

    it('allows only web addresses', () => {
        expect(['https://a.b', 'http://a.b/', 'data:x', 'nonsense', '', null].map(dom.safeExternalUrl)).toEqual(['https://a.b/', 'http://a.b/', null, null, null, null])
    })

    it('open the analytics page in a new tab', () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null)
        const link = dom.createTickerElement('xyz', 'ticker-link', { title: 'T' }) as HTMLAnchorElement
        link.click()
        expect([link.title, link.textContent, link.rel]).toEqual(['T', 'XYZ', 'noopener noreferrer'])
        expect(open).toHaveBeenCalledWith(expect.stringContaining('XYZ'), '_blank', 'noopener,noreferrer')
    })

    it('filter by ticker where the table asks for that, with a separate link to the analytics page', () => {
        const onClick = vi.fn()
        const outer = vi.fn()
        const element = dom.createTickerElement('xyz', 'ticker-link', { behavior: 'filter', onClick })
        element.addEventListener('click', outer)
        const [filter, external] = element.querySelectorAll('a')
        filter.click()
        expect(onClick).toHaveBeenCalledWith('XYZ')
        outer.mockClear()
        external.addEventListener('click', event => event.preventDefault())
        external.dispatchEvent(new MouseEvent('mouseenter'))
        expect(external.style.opacity).toBe('1')
        external.dispatchEvent(new MouseEvent('mouseleave'))
        expect(external.style.opacity).toBe('0.6')
        external.click()
        expect(outer).not.toHaveBeenCalled()
        expect(external.href).toContain('XYZ')
    })

    it('are a dash without a ticker', () => expect(dom.createTickerElement('').textContent).toBe('—'))
})

it('labels table cells for narrow screens', () => {
    const row = document.createElement('tr')
    row.innerHTML = '<td></td><td data-label="old"></td>'
    dom.applyResponsiveLabels(row, ['Ticker'])
    expect([...row.cells].map(cell => cell.getAttribute('data-label'))).toEqual(['Ticker', null])
    dom.applyResponsiveLabels(null, ['x'])
    dom.applyResponsiveLabels(row, [])
    expect(row.cells[0].getAttribute('data-label')).toBe('Ticker')
})

describe('encryption of saved keys', () => {
    const api = crypto.getCrypto()!

    it('gives back the text, with the key kept for the next time', async () => {
        const key = await crypto.loadOrCreateAesKey(localStorage, 'k', api)
        const secret = await crypto.encryptString('päss', api, key)
        expect(secret.ct).not.toContain('päss')
        const sameKey = await crypto.loadOrCreateAesKey(localStorage, 'k', api)
        expect(await crypto.decryptString(secret, api, sameKey)).toBe('päss')
        expect((await crypto.encryptString('päss', api, key)).ct).not.toBe(secret.ct)
    })

    it('fails with another key or changed text instead of returning nonsense', async () => {
        const secret = await crypto.encryptString('abc', api, await crypto.loadOrCreateAesKey(localStorage, 'a', api))
        const other = await crypto.loadOrCreateAesKey(localStorage, 'b', api)
        await expect(crypto.decryptString(secret, api, other)).rejects.toThrow()
    })

    it('knows when the browser cannot encrypt', () => {
        vi.stubGlobal('crypto', undefined)
        vi.stubGlobal('window', { crypto: api })
        expect(crypto.getCrypto()).toBe(api)
        vi.stubGlobal('window', undefined)
        expect(crypto.getCrypto()).toBeNull()
    })
})

describe('consent to send data to an AI provider', () => {
    const at = '2026-01-01'
    it('covers only the provider it was given for, and only what it named', () => {
        expect(consentSatisfies(null, 'gemini')).toBe(false)
        expect(consentSatisfies({ at, provider: 'gemini' }, 'openrouter')).toBe(false)
        expect(consentSatisfies({ at, provider: 'gemini' }, 'gemini')).toBe(true)
        expect(consentSatisfies({ at, provider: 'gemini' }, 'gemini', { minVersion: 2 })).toBe(false)
        expect(consentSatisfies({ at, provider: 'gemini', version: 2 }, 'gemini', { minVersion: 2 })).toBe(true)
    })
})
