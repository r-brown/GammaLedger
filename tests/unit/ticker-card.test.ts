// @vitest-environment jsdom
// The ticker card: from a Finnhub response to what the user reads.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchEarningsSurprise, fetchSignalsData } from '../../src/integrations/finnhub/company-data'
import { buildEarningsDotPlot } from '../../src/ui/position-detail/charts'
import { fmtCap } from '../../src/ui/position-detail/dom'
import { renderFundamentalsColumn } from '../../src/ui/position-detail/fundamentals'
import { renderNewsColumn } from '../../src/ui/position-detail/news'
import { buildPanelSkeleton, createPositionDetailPanelRenderer } from '../../src/ui/position-detail/panel'
import type { StockMetrics } from '@types-gl/integrations'
import { createContext } from './helpers/context'

let responses: Record<string, unknown>
vi.mock('../../src/integrations/finnhub/requests', async original => ({
    ...await original<object>(),
    fetchFinnhubJson: async (url: string) => Object.entries(responses).find(([path]) => url.includes(path))?.[1] ?? []
}))

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T15:00:00Z') }); responses = {} })
afterEach(() => { vi.useRealTimers(); document.body.textContent = '' })

const host = (name = 'Alphabet Inc.') => ({ finnhub: { apiKey: 'made-up' }, profileCache: new Map([['XYZ', { name, industry: 'Media', logo: '', exchange: '' }]]), profilePromiseMap: new Map() })
const signals = async (name?: string) => (await fetchSignalsData.call(host(name) as never, 'XYZ'))!
const filing = (code: string, change: number, date: string, extra = {}) =>
    ({ name: 'DOE JANE', share: 90000, change, transactionPrice: 200, transactionCode: code, transactionDate: date, filingDate: date, isDerivative: false, ...extra })

describe('insider trades', () => {
    it('keeps sales behind newer awards and reads the traded shares', async () => {
        responses = { 'insider-transactions': { data: [
            ...Array.from({ length: 6 }, () => filing('A', 500, '2026-12-17')),
            filing('S', -1500, '2026-11-02'), filing('P', 100, '2026-11-01'),
            filing('S', -10, '2026-08-01'), filing('S', -99, '2026-12-01', { isDerivative: true })
        ] } }
        const { insiders } = await signals()
        // 1500 x 200 and 100 x 200; the August sale is older than 90 days; 6 awards and the derivative are "other".
        expect(insiders.openMarket).toEqual([
            { code: 'S', name: 'DOE JANE', shares: 1500, value: 300000, date: '2026-11-02' },
            { code: 'P', name: 'DOE JANE', shares: 100, value: 20000, date: '2026-11-01' }
        ])
        expect(insiders.others).toBe(7)

        const column = document.createElement('div')
        renderNewsColumn(column, await signals())
        const text = column.textContent!
        expect(text).toContain('1 sale')
        expect(text).toContain('Net −$280K')
        expect(text).toContain('1.5K sh')
        expect(text).toContain('Doe Jane')
        expect(text).toContain('7 awards, exercises and other filings')
        expect(column.querySelectorAll('.pdp-insider-row')).toHaveLength(2)
    })
})

describe('news', () => {
    it('puts headlines that name the company first', async () => {
        const item = (headline: string, datetime: number, summary = '') => ({ headline, datetime, summary, url: '', source: 'Yahoo' })
        responses = { 'company-news': [
            item('Amazon opens up', 9), item('Markets edge higher', 8, 'Alphabet rose.'), item('Google wins a case', 5), item('Microsoft recovers', 7), item('XYZ beats estimates', 6), item('Old story', 1)
        ] }
        expect((await signals()).news.map(entry => entry.headline)).toEqual(['XYZ beats estimates', 'Google wins a case', 'Markets edge higher', 'Amazon opens up', 'Microsoft recovers'])
    })
})

describe('earnings history', () => {
    const quarter = (period: string, quarterNumber: number, actual: number, estimate: number) =>
        ({ period, quarter: quarterNumber, year: 2026, actual, estimate, surprisePercent: (actual - estimate) / estimate * 100 })

    it('runs from the oldest quarter to the newest, with a sign on a miss', async () => {
        responses = { '/stock/earnings': [quarter('2026-09-30', 3, 2, 2.44), quarter('2026-06-30', 2, 2, 2), quarter('2026-03-31', 1, 2.11, 2)] }
        const plot = buildEarningsDotPlot((await fetchEarningsSurprise.call(host() as never, 'XYZ'))!)
        expect([...plot.querySelectorAll('text')].map(node => node.textContent)).toEqual([
            "Q1'26", 'Beat', '+$0.11', "Q2'26", 'Met', '$0.00', "Q3'26", 'Miss', '−$0.44'
        ])
    })
})

const metrics = new Proxy({}, { get: (_, key) => ({
    beta: 1.2, netMarginTTM: 50, operatingMarginTTM: 33.2, peTTM: 15, roeTTM: 42.6, week52High: 409, week52Low: 259, currentPrice: 111,
    epsAnnual: [{ period: '2024-12-31', v: 8 }, { period: '2025-12-31', v: 10.5 }], peAnnualSeries: [],
    grossMarginSeries: [{ period: '2024-12-31', v: 0.55 }, { period: '2025-12-31', v: 0.6 }], fcfMarginSeries: []
} as Record<string, unknown>)[String(key)] ?? null }) as unknown as StockMetrics

describe('fundamentals', () => {
    const column = document.createElement('div')
    const value = (label: string) => [...column.querySelectorAll('.pdp-kv')].find(node => node.firstChild!.textContent === label)!.lastElementChild!

    it('shows how old the price is, and no price of unknown age', () => {
        renderFundamentalsColumn(column, metrics, { price: 289.42, at: '2026-12-24T14:32:00Z' })
        expect(column.querySelector('.pdp-range-price-label')!.textContent).toMatch(/^\$289\.42 · loaded \d{1,2}:32/)
        renderFundamentalsColumn(column, metrics, null)
        expect(column.textContent).not.toContain('$111')
    })

    it('marks a P/E lowered by one-off gains and leaves good figures uncolored', () => {
        renderFundamentalsColumn(column, metrics, null)
        expect(value('P/E TTM').className).toContain('warn')
        expect(value('ROE').className).not.toContain('pos')
        expect(value('Net Margin').className).not.toContain('pos')
    })

    it('gives the first and the last value of a trend', () => {
        renderFundamentalsColumn(column, metrics, null)
        expect([...column.querySelectorAll('.pdp-sparkline-label')].map(node => node.textContent)).toEqual([
            'EPS2024: $8.00 → 2025: $10.50', 'Gross Margin2024: 55% → 2025: 60%'
        ])
    })

    it('writes trillions', () => expect([fmtCap(3536400), fmtCap(12300), fmtCap(500)]).toEqual(['$3.54T', '$12.3B', '$500M']))
})

describe('card', () => {
    const legs = [{ id: 'T-L1', orderType: 'STO', type: 'PUT', quantity: 1, multiplier: 100, strike: 50, premium: 2, fees: 1, executionDate: '2026-12-01', expirationDate: '2027-02-19' }]
    const trade = { id: 'T', ticker: 'XYZ', strategy: 'Cash-Secured Put', status: 'Open', legs }
    function open(item: object, getCurrentPrice?: () => Promise<object>) {
        const app = Object.assign(createContext({ now: '2026-12-24T15:00:00Z' }), {
            metricsCache: new Map([['XYZ', metrics]]), signalsCache: new Map([['XYZ', 'error']]), profileCache: new Map([['XYZ', 'error']]), earningsCache: new Map([['XYZ', 'loading']]),
            metricsPromiseMap: new Map(), signalsPromiseMap: new Map(), profilePromiseMap: new Map(), earningsPromiseMap: new Map(),
            fetchSignalsData: async () => null, fetchCompanyProfile: async () => null,
            earningsMap: new Map([['XYZ', { date: '2027-01-28' }]]), getCachedQuote: () => null, getCurrentPrice
        })
        vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
        const Renderer = createPositionDetailPanelRenderer(app as never, { threeCol: true, tradeBreakdown: true })
        const renderer = new Renderer()
        renderer.init({ node: { data: { _parentTrade: item } }, api: {} } as never)
        document.body.append(renderer.getGui())
        return renderer.getGui()
    }

    it('starts with the position and its dividends, then trades, signals, fundamentals and news', () => {
        const panel = buildPanelSkeleton('XYZ', { threeCol: true, tradeBreakdown: true })
        expect([...panel.querySelectorAll<HTMLElement>('[data-role]')].map(node => node.dataset.role).filter(role => !['identity', 'scores', 'ai-read', 'ai-actions'].includes(role!)))
            .toEqual(['position', 'dividends', 'trade-breakdown', 'signals', 'fundamentals', 'news'])
    })

    it('says how the open position stands once the price arrives', async () => {
        const panel = open(trade, async () => ({ price: 45, fetchedAt: '2026-12-24T14:32:00Z' }))
        const section = panel.querySelector('[data-role="position"]')!
        expect(section.textContent).toContain('$48.01')
        await new Promise(resolve => setTimeout(resolve))
        const text = section.textContent!
        // 48.01 / 45 = +6.7%; at 45 the put costs 500: 199 - 500 = -301.
        for (const part of ['Short 1 × $50 put', '$5.00 in the money', '57 days', '6.7% above the price', '$199.00', '-$4,801.00', '-$301.00', 'before expiration']) expect(text).toContain(part)
    })

    it('has no position section for a closed trade', () => {
        const closed = { ...trade, status: 'Closed', legs: [...legs, { ...legs[0], id: 'T-L2', orderType: 'BTC', premium: 1, executionDate: '2026-12-10' }] }
        expect(open(closed).querySelector('[data-role="position"]')).toBeNull()
    })
})
