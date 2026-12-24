// The badges of the detail panel. Limits: .agents/superpowers/specs/2026-12-24-ticker-badges-design.md
import { describe, expect, test } from 'vitest'
import { computeAssignmentConvictionScore as own, computeBalanceSheetScore as balance, computePreTradeRiskScore as risk, computeValuationScore as valuation } from '@calculations/stock-scores'
import type { StockMetrics } from '@types-gl/integrations'

const metrics = (extra: Partial<StockMetrics>): StockMetrics => ({
    beta: null, vol3MonthStd: null, return5Day: null, return13Week: null, return52Week: null, forwardPE: null, pfcfTTM: null,
    currentRatio: null, debtToEquity: null, roeTTM: null, interestCoverage: null, peTTM: null, epsTTM: null,
    peAnnualSeries: [], fcfMarginSeries: [], ...extra
}) as StockMetrics
const yearly = (...values: number[]) => values.map((v, index) => ({ period: `${2026 - values.length + index}-12-31`, v }))

describe('risk', () => {
    const calm = { beta: 1, vol3MonthStd: 20 }
    test.each([
        [{ beta: 1.6 }, 'red'], [{ vol3MonthStd: 51 }, 'red'], [{ return5Day: -6, return52Week: -20 }, 'red'], [{ ...calm, return13Week: -31 }, 'red'],
        [{ return5Day: -6, return52Week: 10 }, 'yellow'], [{ beta: 1.3 }, 'yellow'], [{ vol3MonthStd: 31 }, 'yellow'],
        [{ ...calm, return13Week: -15.1 }, 'yellow'], [{ ...calm, return5Day: 8.1 }, 'yellow'],
        [{ beta: 1.2, vol3MonthStd: 30, return5Day: -3, return13Week: -15 }, 'green'], [{ ...calm, return5Day: 8 }, 'green'],
        [{}, 'none'], [{ return5Day: 1 }, 'none']
    ])('%j is %s', (extra, grade) => {
        expect(risk(metrics(extra)).grade).toBe(grade)
    })
    test('names what decided the grade', () => {
        expect(risk(metrics({ ...calm, return5Day: 10.5, return13Week: -18.3, return52Week: -5.5 })).reason)
            .toBe('Up 10.5% in 5 days (limit 8%); down 18.3% in 13 weeks (limit 15%)')
        expect(risk(metrics({ beta: 1.7, vol3MonthStd: 38 })).reason).toBe('Beta 1.7 (limit 1.5)') // the red limit, not the yellow ones
        expect(risk(metrics({ beta: 1.21 })).reason).toBe('Beta 1.21 (limit 1.2)')
        expect(risk(metrics(calm)).reason).toBe('Everything known is within the limits')
        expect(risk(metrics({})).reason).toBe('No beta or volatility from Finnhub')
    })
    test('earnings before the position expires raise green to yellow, and never lower red', () => {
        const earnings = { earningsBeforeExpiration: '2027-01-28' }
        expect(risk(metrics(calm), earnings)).toMatchObject({ grade: 'yellow', reason: 'Earnings on 2027-01-28, before this position expires' })
        expect(risk(metrics({ beta: 1.7 }), earnings)).toMatchObject({ grade: 'red', reason: 'Beta 1.7 (limit 1.5); earnings on 2027-01-28, before this position expires' })
        expect(risk(metrics({}), earnings).grade).toBe('yellow')
    })
    test('the detail lists what is known', () => {
        expect(risk(metrics({ beta: 1, vol3MonthStd: 25.4, return5Day: 2.26, return13Week: -4 })).detail).toBe('β1.0 · HV25% · 5D +2.3% · 13W -4%')
        expect(risk(metrics({})).detail).toBe('—')
    })
})

describe('balance sheet', () => {
    test.each([
        ['liquid, little debt', { currentRatio: 1.6, debtToEquity: 0.4, interestCoverage: 6 }, 'healthy'],
        ['coverage unknown', { currentRatio: 1.5, debtToEquity: 0.2 }, 'healthy'],
        ['coverage only 3x', { currentRatio: 1.6, debtToEquity: 0.4, interestCoverage: 3 }, 'ok'],
        ['middling ratios', { currentRatio: 1.2, debtToEquity: 0.8 }, 'ok'],
        ['a loss is never healthy', { currentRatio: 3, debtToEquity: 0.1, epsTTM: -1 }, 'ok'],
        ['short of cash', { currentRatio: 0.9, debtToEquity: 0.1 }, 'weak'],
        ['much debt', { currentRatio: 1.2, debtToEquity: 2.5, interestCoverage: 4 }, 'weak'],
        ['negative equity', { currentRatio: 1.2, debtToEquity: -3 }, 'weak'],
        ['profit barely pays the interest', { currentRatio: 1.6, debtToEquity: 0.8, interestCoverage: 1.2 }, 'weak'],
        ['...which does not matter with little debt', { currentRatio: 1.2, debtToEquity: 0.4, interestCoverage: 0.6 }, 'ok'],
        ['weak ratios, interest paid many times over', { currentRatio: 0.99, debtToEquity: 2.5, interestCoverage: 600, epsTTM: 6 }, 'ok'],
        ['...but not with a loss', { currentRatio: 0.99, debtToEquity: 0.3, interestCoverage: 140, epsTTM: -5 }, 'weak'],
        ['negative coverage says nothing', { currentRatio: 1.6, debtToEquity: 0.2, interestCoverage: -5, epsTTM: 13 }, 'healthy']
    ])('%s', (_name, extra, grade) => {
        expect(balance(metrics(extra)).grade).toBe(grade)
    })
    test('is not rated without a current ratio or for financial companies', () => {
        expect(balance(metrics({}))).toMatchObject({ grade: 'none', detail: '—', reason: 'No current ratio from Finnhub' })
        for (const industry of ['Banking', 'Insurance', 'Financial Services']) {
            expect(balance(metrics({ currentRatio: 0.4, debtToEquity: 8 }), { industry })).toMatchObject({ grade: 'none', reason: 'These ratios do not fit banks, insurers and other financial companies' })
        }
        expect(balance(metrics({ currentRatio: 0.4 }), { industry: 'Technology' }).grade).toBe('weak')
    })
    test('reasons and detail', () => {
        expect(balance(metrics({ currentRatio: 0.9, debtToEquity: 2.5 }))).toMatchObject({
            detail: 'CR 0.9 · D/E 2.5', reason: 'Current ratio 0.90 is below 1; debt is 2.5× equity (limit 2)' })
        expect(balance(metrics({ currentRatio: 0.9, debtToEquity: 0.3, interestCoverage: 600 }))).toMatchObject({
            detail: 'CR 0.9 · D/E 0.3 · IC 600×', reason: 'Current ratio 0.90 is below 1, but profit covers the interest 600×' })
        expect(balance(metrics({ currentRatio: 1.2, debtToEquity: -3 })).reason).toBe('Debts are larger than assets')
        expect(balance(metrics({ currentRatio: 1.6, debtToEquity: 0.8, interestCoverage: 1.2 })).reason).toBe('Profit covers the interest only 1.2×')
        expect(balance(metrics({ currentRatio: 2, debtToEquity: 0.2 })).reason).toBe('Enough liquid assets and little debt')
        expect(balance(metrics({ currentRatio: 1.2, debtToEquity: 0.4 })).reason).toBe('Nothing critical, but not every figure is strong')
    })
})

describe('valuation', () => {
    // 5 years at 10, 20, 30, 40, 50; three older years that must not count.
    const history = yearly(1, 2, 3, 10, 20, 30, 40, 50)
    test.each([
        [12, 'cheap', 'P/E 12× is higher than in 1 of the last 5 years'],
        [25, 'fair', 'P/E 25× is higher than in 2 of the last 5 years'],
        [45, 'expensive', 'P/E 45× is higher than in 4 of the last 5 years'],
        [9, 'cheap', 'P/E 9× is lower than in all of the last 5 years'],
        [60, 'expensive', 'P/E 60× is higher than in all of the last 5 years']
    ])('P/E %i against the last 5 years is %s', (peTTM, grade, reason) => {
        expect(valuation(metrics({ peTTM, peAnnualSeries: history }))).toMatchObject({ grade, reason })
    })
    test('reads the years in any order', () => {
        expect(valuation(metrics({ peTTM: 12, peAnnualSeries: [...history].reverse() })).grade).toBe('cheap')
    })
    test('four profitable years are enough, three are not', () => {
        expect(valuation(metrics({ peTTM: 12, peAnnualSeries: yearly(-5, 10, 20, 30, 40) })).reason).toBe('P/E 12× is higher than in 1 of the last 4 profitable years')
        expect(valuation(metrics({ peTTM: 12, forwardPE: 20, peAnnualSeries: yearly(-5, -5, 20, 30, 40) }))).toMatchObject({ grade: 'fair', detail: 'Fwd P/E 20×' })
    })
    test.each([[12, 'cheap'], [20, 'fair'], [26, 'expensive'], [-3, 'none'], [null, 'none']])('forward P/E %s without history is %s', (forwardPE, grade) => {
        expect(valuation(metrics({ forwardPE })).grade).toBe(grade)
    })
    test('a company with a loss is not valued', () => {
        expect(valuation(metrics({ epsTTM: -1.6, peTTM: 12, forwardPE: 12, peAnnualSeries: history })))
            .toMatchObject({ grade: 'none', detail: 'EPS -1.60', reason: 'A loss over the last 12 months, so there is no P/E to judge' })
    })
})

describe('would I own it', () => {
    const solid = { currentRatio: 2, debtToEquity: 0.4 }     // healthy: 25
    const middling = { currentRatio: 1.2, debtToEquity: 0.8 } // ok: 15
    test.each([
        [{ forwardPE: 10, pfcfTTM: 10, roeTTM: 25, ...solid }, 'safe', 25],
        [{ forwardPE: 20, pfcfTTM: 20, roeTTM: 15, ...middling }, 'caution', 15.8],                       // (15+15+18+15)/4
        [{ forwardPE: 30, pfcfTTM: 30, roeTTM: 5, ...middling }, 'avoid', 8.8],                           // (5+5+10+15)/4
        [{ epsTTM: -4.7, pfcfTTM: 18, roeTTM: 2402, currentRatio: 1.1, debtToEquity: 118 }, 'avoid', 3.8], // Boeing 2023: (0+15+0+0)/4
        [{ forwardPE: 12, pfcfTTM: -8, roeTTM: 12, ...middling }, 'caution', 14.5],                       // cash burn: (25+0+18+15)/4
        [{ forwardPE: 12, roeTTM: 12, fcfMarginSeries: yearly(0.2, -0.1), ...middling }, 'caution', 14.5], // the same from the yearly figures
        [{ forwardPE: 12, pfcfTTM: 12, roeTTM: 160, ...middling }, 'safe', 20.8],                         // ROE capped: (25+25+18+15)/4
        [{ forwardPE: 12, pfcfTTM: 12, roeTTM: 40, currentRatio: 1.2, debtToEquity: -3 }, 'caution', 12.5] // negative equity: (25+25+0+0)/4
    ])('%j is %s', (extra, grade, average) => {
        expect(own(metrics(extra))).toMatchObject({ grade, reason: expect.stringContaining(`${average} of 25 points on average`) })
    })
    test('needs two parts', () => {
        expect(own(metrics({}))).toMatchObject({ grade: 'none', detail: '—', reason: 'Too little data from Finnhub' })
        expect(own(metrics({ forwardPE: 10 })).grade).toBe('none')
        expect(own(metrics({ forwardPE: 10, roeTTM: 25 })).grade).toBe('safe')
    })
    test('a bank is judged by its earnings only', () => {
        const bank = own(metrics({ forwardPE: 10, roeTTM: 16, pfcfTTM: 3, currentRatio: 0.4, debtToEquity: 8 }), { industry: 'Banking' })
        expect(bank).toMatchObject({ grade: 'safe', detail: 'P/E 10× · ROE 16%' }) // (25+18)/2 = 21.5
    })
    test('shows the points of each part and names the weakest', () => {
        const score = own(metrics({ forwardPE: 30, pfcfTTM: 12, roeTTM: 25, ...middling }))
        expect(score.facts).toEqual([
            { label: 'Forward P/E', value: '30×: 5 of 25 points' }, { label: 'P/FCF', value: '12×: 25 of 25 points' },
            { label: 'ROE', value: '25%: 25 of 25 points' }, { label: 'Balance sheet', value: 'OK: 15 of 25 points' }
        ])
        expect(score.reason).toBe('17.5 of 25 points on average. Weakest: forward P/E')
        expect(score.detail).toBe('P/E 30× · P/FCF 12× · ROE 25% · Balance sheet OK')
    })
})

describe('a P/E lowered by gains outside the business', () => {
    const cheap = { peTTM: 15, epsTTM: 19, peAnnualSeries: yearly(20, 21, 22, 23, 24) }
    const gains = { ...cheap, netMarginTTM: 50, operatingMarginTTM: 33.2 }
    test('forward P/E decides instead', () => {
        expect(valuation(metrics(cheap)).grade).toBe('cheap')
        expect(valuation(metrics({ ...gains, forwardPE: 18 }))).toMatchObject({
            grade: 'fair',
            reason: 'Net margin 50% is far above operating margin 33.2%: gains outside the business make the P/E look low. Forward P/E 18× (cheap below 13, expensive above 25)'
        })
        expect(valuation(metrics(gains)).grade).toBe('none')
    })
    test('a small difference, an unknown margin, a bank and an expensive P/E change nothing', () => {
        expect(valuation(metrics({ ...cheap, netMarginTTM: 39.8, operatingMarginTTM: 33.2 })).grade).toBe('cheap') // 1.2 x 33.2 = 39.84
        expect(valuation(metrics({ ...cheap, netMarginTTM: 50, operatingMarginTTM: null })).grade).toBe('cheap')
        expect(valuation(metrics(gains), { industry: 'Banking' }).grade).toBe('cheap')
        expect(valuation(metrics({ ...gains, peTTM: 30, forwardPE: 18 })).grade).toBe('expensive')
    })
})
