// @vitest-environment jsdom
// The badges as shown in the detail panel, from a Finnhub response to the tooltip.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchStockMetrics } from '../../src/integrations/finnhub/company-data'
import { buildSparklineSVG } from '../../src/ui/position-detail/charts'
import { buildPanelSkeleton, triggerDataFetch } from '../../src/ui/position-detail/panel'
import type { CompanyProfile, StockMetrics } from '@types-gl/integrations'

vi.mock('../../src/integrations/finnhub/requests', async original => ({
    ...await original<object>(),
    fetchFinnhubJson: async () => response
}))

const newestFirst = (...values: number[]) => values.map((v, index) => ({ period: `${2025 - index}-12-31`, v }))
/** Made up, in the shape Finnhub sends: the newest year first, more than 5 years. */
const response = {
    metric: {
        beta: 1, '3MonthADReturnStd': 38, '5DayPriceReturnDaily': 10.5, '13WeekPriceReturnDaily': -18.3, '52WeekPriceReturnDaily': -5.5,
        peBasicExclExtraTTM: 21, epsTTM: 4, pfcfShareTTM: 20, roeTTM: 15, forwardPE: 16,
        currentRatioAnnual: 0.8, currentRatioQuarterly: 1.6, 'totalDebt/totalEquityAnnual': 3, 'totalDebt/totalEquityQuarterly': 0.4,
        netInterestCoverageAnnual: 2, netInterestCoverageTTM: 9
    },
    series: { annual: { pe: newestFirst(20, 30, 40, 50, 60, 1, 2, 3, 4), eps: newestFirst(5, 4, 3), fcfMargin: newestFirst(0.3, 0.2) } }
}

let metrics: StockMetrics
beforeEach(async () => {
    metrics = (await fetchStockMetrics.call({ finnhub: { apiKey: 'made-up' } } as never, 'XYZ'))!
})
afterEach(() => { document.body.textContent = '' })

async function openPanel(industry: string, trade: Record<string, unknown> | null = null, strike: number | null = null) {
    const profile: CompanyProfile = { name: 'Made Up', industry, logo: '', exchange: '' }
    const context = {
        metricsCache: new Map([['XYZ', metrics]]), signalsCache: new Map([['XYZ', 'error']]), profileCache: new Map(), earningsCache: new Map([['XYZ', 'loading']]),
        metricsPromiseMap: new Map(), signalsPromiseMap: new Map(), profilePromiseMap: new Map(), earningsPromiseMap: new Map(),
        earningsMap: new Map([['XYZ', { date: '2027-01-28' }]]), currentDate: new Date('2026-12-24T15:00:00Z'),
        isClosedStatus: (status: unknown) => status === 'Closed',
        fetchSignalsData: async () => null, fetchCompanyProfile: async () => profile,
        getCachedQuote: () => ({ value: { price: 50 } })
    }
    const panel = buildPanelSkeleton('XYZ')
    document.body.append(panel)
    triggerDataFetch(context as never, 'XYZ', panel, strike, false, trade)
    await new Promise(resolve => setTimeout(resolve))
    return panel
}
const badge = (panel: HTMLElement, name: string) => [...panel.querySelectorAll<HTMLElement>('.pdp-score-pill')].find(pill => pill.textContent!.includes(name))!
function tooltip(panel: HTMLElement, name: string): string {
    badge(panel, name).dispatchEvent(new Event('mouseenter'))
    return document.querySelector('.formula-tooltip.is-visible')!.textContent!
}

it('reads the latest quarter, and the years oldest first', () => {
    expect(metrics).toMatchObject({ currentRatio: 1.6, debtToEquity: 0.4, interestCoverage: 9, epsTTM: 4 })
    expect(metrics.epsAnnual.map(year => year.v)).toEqual([3, 4, 5])
    expect(metrics.fcfMarginSeries.map(year => year.v)).toEqual([0.2, 0.3])
})

it('a growing figure draws a rising line', () => {
    const points = buildSparklineSVG(metrics.epsAnnual.map(year => year.v)).querySelector('polyline')!.getAttribute('points')!.split(' ')
    const heights = points.map(point => Number(point.split(',')[1]))
    expect(heights).toEqual([...heights].sort((a, b) => b - a)) // y counts from the top
    expect(heights[0]).toBeGreaterThan(heights[2]!)
})

it('every badge says why, with the figures of this ticker', async () => {
    const panel = await openPanel('Technology')
    expect(tooltip(panel, 'Risk')).toContain('Volatility 38% (limit 30%); up 10.5% in 5 days (limit 8%); down 18.3% in 13 weeks (limit 15%)')
    expect(tooltip(panel, 'Cheap')).toContain('P/E 21× is higher than in 1 of the last 5 years')
    expect(tooltip(panel, 'Balance Sheet')).toContain('Enough liquid assets and little debt')
    expect(tooltip(panel, 'Own?')).toContain('18.3 of 25 points on average. Weakest: forward P/E') // (15+15+18+25)/4
    expect(tooltip(panel, 'Own?')).toContain('Rules of thumb')
})

it('the reason is also there for the keyboard and for screen readers', async () => {
    const pill = badge(await openPanel('Technology'), 'Balance Sheet')
    expect(pill.tabIndex).toBe(0)
    expect(pill.getAttribute('aria-label')).toBe('Balance Sheet Health: healthy. Enough liquid assets and little debt')
    pill.dispatchEvent(new Event('focus'))
    expect(document.querySelectorAll('.formula-tooltip')).toHaveLength(1)
    pill.dispatchEvent(new Event('blur'))
    expect(document.querySelectorAll('.formula-tooltip')).toHaveLength(0)
})

it('a bank is not rated by its debts once its industry is known', async () => {
    const panel = await openPanel('Banking')
    expect(badge(panel, 'Balance Sheet').textContent).toBe('⚪ Balance Sheet: not rated')
})

it('an open position: earnings before it expires, and the distance to its strike', async () => {
    const trade = { status: 'Open', expirationDate: '2027-02-19' }
    const panel = await openPanel('Technology', trade, 45)
    expect(tooltip(panel, 'Risk')).toContain('earnings on 2027-01-28, before this position expires')
    expect(tooltip(panel, 'Own?')).toContain('$45.00, 10% below the price')
    document.body.textContent = ''
    expect(tooltip(await openPanel('Technology', { ...trade, expirationDate: '2027-01-15' }, 55), 'Risk')).not.toContain('earnings on')
    document.body.textContent = ''
    const closed = await openPanel('Technology', { ...trade, status: 'Closed' }, 45)
    expect(tooltip(closed, 'Risk') + tooltip(closed, 'Own?')).not.toMatch(/earnings on|below the price/)
})

it('a company with a loss has no valuation, and missing data gets no color', async () => {
    metrics = { ...metrics, epsTTM: -2, beta: null, vol3MonthStd: null, return5Day: null, return13Week: null }
    const panel = await openPanel('Technology')
    expect(badge(panel, 'Earnings').textContent).toBe('⚪ No Earnings')
    expect(badge(panel, 'Risk').textContent).toBe('⚪ Risk: no data')
})
