import { describe, expect, test } from 'vitest'
import { computeAssignmentConvictionScore, computeBalanceSheetScore, computePreTradeRiskScore, computeValuationScore } from '@calculations/stock-scores'
import type { StockMetrics } from '@types-gl/integrations'

const metrics = (extra: Partial<StockMetrics>): StockMetrics => ({
    beta: null, vol3MonthStd: null, return5Day: null, return52Week: null, forwardPE: null, pfcfTTM: null, currentRatio: null,
    debtToEquity: null, roeTTM: null, interestCoverage: null, peTTM: null, peAnnualSeries: [], ...extra
}) as StockMetrics

test.each([
    [{ beta: 1.6 }, 'red'], [{ vol3MonthStd: 51 }, 'red'], [{ return5Day: -6, return52Week: -20 }, 'red'],
    [{ return5Day: -6, return52Week: 10 }, 'yellow'], [{ beta: 1.3 }, 'yellow'], [{ vol3MonthStd: 31 }, 'yellow'],
    [{ beta: 1.2, vol3MonthStd: 30, return5Day: -3 }, 'green'], [{}, 'green']
])('risk of %j is %s', (extra, grade) => {
    expect(computePreTradeRiskScore(metrics(extra)).grade).toBe(grade)
})

test('the risk detail lists what is known', () => {
    expect(computePreTradeRiskScore(metrics({ beta: 1, vol3MonthStd: 25.4, return5Day: 2.26 })).detail).toBe('β1.0 · HV25% · 5D +2.3%')
    expect(computePreTradeRiskScore(metrics({ return5Day: -2 })).detail).toBe('5D -2%')
})

describe('would I own it', () => {
    // Points per known ratio, averaged: 18 and more is safe, 11 and more caution.
    test.each([
        [{ forwardPE: 10, pfcfTTM: 10, currentRatio: 2, debtToEquity: 0.4, roeTTM: 25 }, 'safe'],      // 25 each
        [{ forwardPE: 20, pfcfTTM: 20, currentRatio: 1.5, debtToEquity: 0.8, roeTTM: 15 }, 'caution'], // (15+15+20+18+18)/5 = 17.2
        [{ forwardPE: 30, pfcfTTM: 30, currentRatio: 1, debtToEquity: 1.5, roeTTM: 5 }, 'avoid'],      // (5+5+10+10+10)/5 = 8
        [{ forwardPE: -5, pfcfTTM: -5, currentRatio: 0.5, debtToEquity: 3, roeTTM: -2 }, 'avoid'],     // losses give no P/E points
        [{}, 'caution']
    ])('%j: %s', (extra, grade) => {
        expect(computeAssignmentConvictionScore(metrics(extra)).grade).toBe(grade)
    })
    test('detail', () => {
        expect(computeAssignmentConvictionScore(metrics({ forwardPE: 20, currentRatio: 1.5, roeTTM: 15 })).detail).toBe('P/E 20× · CR 1.5 · ROE 15%')
        expect(computeAssignmentConvictionScore(metrics({ pfcfTTM: 10 })).detail).toBe('')
        expect(computeAssignmentConvictionScore(metrics({})).detail).toBe('—')
    })
})

test.each([
    [{ currentRatio: 0.9, debtToEquity: 0.1 }, 'weak', 'CR 0.9 · D/E 0.1'], [{ debtToEquity: 2.5 }, 'weak', 'D/E 2.5'],
    [{ currentRatio: 1.6, debtToEquity: 0.4, interestCoverage: 6 }, 'healthy', 'CR 1.6 · D/E 0.4 · IC 6×'], [{ currentRatio: 1.5 }, 'healthy', 'CR 1.5'],
    [{ debtToEquity: 0.2 }, 'healthy', 'D/E 0.2'], [{ currentRatio: 1.6, debtToEquity: 0.4, interestCoverage: 3 }, 'ok', 'CR 1.6 · D/E 0.4 · IC 3×'],
    [{ currentRatio: 1.2, debtToEquity: 0.4 }, 'ok', 'CR 1.2 · D/E 0.4'], [{}, 'ok', '—']
])('balance sheet of %j is %s', (extra, grade, detail) => {
    expect(computeBalanceSheetScore(metrics(extra))).toEqual({ grade, detail })
})

describe('valuation', () => {
    const history = [10, 20, 30, 40].map(v => ({ period: '2025', v })) as StockMetrics['peAnnualSeries']
    test.each([[12, 'cheap', 'PE 12× · 25th %ile'], [25, 'fair', 'PE 25× · 50th %ile'], [35, 'expensive', 'PE 35× · 75th %ile']])(
        'P/E %i against its own history is %s', (peTTM, grade, detail) => {
            expect(computeValuationScore(metrics({ peTTM, peAnnualSeries: history }))).toEqual({ grade, detail })
        })
    test.each([[12, 'cheap'], [20, 'fair'], [26, 'expensive'], [-3, 'fair'], [null, 'fair']])('forward P/E %s without history is %s', (forwardPE, grade) => {
        expect(computeValuationScore(metrics({ forwardPE })).grade).toBe(grade)
    })
    test('years with a loss do not count as history', () => {
        const losses = [{ period: '2025', v: -5 }, ...history.slice(1)] as StockMetrics['peAnnualSeries']
        expect(computeValuationScore(metrics({ peTTM: 12, peAnnualSeries: losses, forwardPE: 12 })).detail).toBe('Fwd P/E 12×')
    })
})
