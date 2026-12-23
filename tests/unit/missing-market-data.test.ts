// A value the provider did not send must stay unknown; 0 is a statement about the company or the price.
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as priceCellModule from '../../src/integrations/finnhub/price-cell'
import * as companyDataModule from '../../src/integrations/finnhub/company-data'
import { toFiniteNumber } from '../../src/utils/formatting'

function respond(body: unknown) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body))))
    return { finnhub: { apiKey: 'test', maxRequestsPerMinute: 60, cache: new Map() }, earningsMap: new Map(), currentView: 'dashboard' } as never
}

afterEach(() => { vi.unstubAllGlobals() })

describe('missing market data', () => {
    it.each([[null, null], [undefined, null], ['', null], [' ', null], ['x', null], [NaN, null], [Infinity, null], [false, null], [[], null], [0, 0], ['0', 0], ['1.5', 1.5], [-2, -2]])(
        'reads %j as %j', (value, expected) => { expect(toFiniteNumber(value)).toBe(expected) })

    it('shows no daily change when the provider gives only a price', () => {
        const quote = { price: 100, change: null, changePercent: null, previousClose: null }
        expect(priceCellModule.getQuoteChangePercent(quote)).toBeNull()
        expect(priceCellModule.getQuoteChangeValue(quote)).toBeNull()
    })

    it('works the change out from the previous close: 100 after 80 is +20, +25%', () => {
        const quote = { price: 100, change: null, changePercent: null, previousClose: 80 }
        expect(priceCellModule.getQuoteChangePercent(quote)).toBe(25)
        expect(priceCellModule.getQuoteChangeValue(quote)).toBe(20)
    })

    it('does not take a previous close of 0 for a price', () => {
        const quote = { price: 100, change: null, changePercent: null, previousClose: 0 }
        expect(priceCellModule.getQuoteChangeValue(quote)).toBeNull()
        expect(priceCellModule.getQuoteChangePercent(quote)).toBeNull()
    })

    it('keeps a real change of zero', () => {
        expect(priceCellModule.getQuoteChangePercent({ price: 80, change: 0, changePercent: 0, previousClose: 80 })).toBe(0)
    })

    it('leaves unreported earnings unknown', async () => {
        const context = respond([{ period: '2026-12-31', quarter: 4, year: 2026, actual: null, estimate: 1.2, surprisePercent: null }])
        expect(await companyDataModule.fetchEarningsSurprise.call(context, 'ABC')).toEqual([
            { period: '2026-12-31', quarter: 4, year: 2026, actual: null, estimate: 1.2, surprisePercent: null }])
    })

    it('leaves the estimate of the next earnings unknown', async () => {
        const context = respond({ earningsCalendar: [{ symbol: 'ABC', date: '2999-01-01', hour: 'amc', quarter: 1, year: 2999, epsEstimate: null }] })
        expect(await companyDataModule.fetchEarningsDate.call(context, 'ABC', '2999-12-31')).toMatchObject({ date: '2999-01-01', epsEstimate: null })
    })

    it('leaves company metrics unknown and skips empty years', async () => {
        const context = respond({ metric: { beta: null, roeTTM: 0, peBasicExclExtraTTM: null, peNormalizedAnnual: 12 }, series: { annual: { eps: [{ period: '2025', v: null }, { period: '2024', v: 2 }] } } })
        expect(await companyDataModule.fetchStockMetrics.call(context, 'ABC')).toMatchObject({ beta: null, roeTTM: 0, peTTM: 12, epsAnnual: [{ period: '2024', v: 2 }] })
    })
})
