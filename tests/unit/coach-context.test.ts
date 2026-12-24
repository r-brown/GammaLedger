// What the AI Coach is told about the book, from real calculations. Expected values are worked out by hand.
import { describe, expect, test } from 'vitest'
import { AI_READ_QUESTIONS, toAIReadView } from '../../src/ai/ai-read'
import { gatherCoachContext, type CoachHost } from '../../src/ai/coach-context'
import { buildCoachRequestPrompt, COACH_SYSTEM_PROMPT } from '../../src/ai/coach-prompts'
import { LocalInsightsAgent } from '../../src/ai/local-agent'
import { buildPositionAskQuestion, buildTickerContext, type TickerContextInput } from '../../src/ai/ticker-context'
import { createContext, type ContextOptions } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const LEAPS = '2028-01-21'
const shortPut = (strategy = 'Cash-Secured Put') => trade(strategy, [leg('STO', 'PUT', 100, 2)], { id: 'PUT', ticker: 'AAA' })
const nakedCall = () => trade('Short Call', [leg('STO', 'CALL', 120, 1)], { id: 'NAKED', ticker: 'BBB' })
const pmcc = () => trade("Poor Man's Covered Call", [leg('BTO', 'CALL', 80, 25, 1, LEAPS), leg('STO', 'CALL', 110, 2)], { id: 'PMCC', ticker: 'CCC' })
const wheel = () => trade('Wheel', [
    leg('STO', 'PUT', 100, 2, 1, '2026-12-18'), shares('BTO', 100, 100, '2026-12-18', { isAssignment: true })
], { id: 'WHEEL', ticker: 'DDD' })

const snapshot = (trades: Record<string, unknown>[], options: ContextOptions = {}) => {
    const context = createContext(options)
    context.stats(trades)
    return JSON.parse(gatherCoachContext.call(context as unknown as CoachHost))
}

describe('the Coach snapshot', () => {
    test('a wheel that has only sold a put holds no shares', () => {
        const { stock, book } = snapshot([shortPut('Wheel')])
        expect(stock).toEqual([])
        expect(book.heldStockPositions).toBe(0)
    })

    test('held shares and the long calls of a PMCC are told apart', () => {
        const { stock } = snapshot([wheel(), pmcc()], { quotes: { DDD: 103 } })
        expect(stock).toHaveLength(2)
        // Bought at 100 less the 2 of put premium; worth 103 now.
        expect(stock.find((row: { ticker: string }) => row.ticker === 'DDD'))
            .toMatchObject({ kind: 'shares', shares: 100, basisPerShare: 98, unrealizedPL: 500, coverage: 'uncovered' })
        expect(stock.find((row: { ticker: string }) => row.ticker === 'CCC')).toMatchObject({ kind: 'pmcc long calls', shares: 100 })
    })

    test('unrealized P&L is of the whole book, with the number of positions that have no price', () => {
        // Without a quote the short put counts at its full credit of 200.
        const { book } = snapshot([shortPut()])
        expect(book).toMatchObject({ unrealizedPL: 200, unrealizedUnpricedPositions: 1 })
        expect(book).not.toHaveProperty('heldSharesUnrealizedPL')
        // Buying it back costs 150 now, so 50 of the 200 is profit.
        const priced = snapshot([shortPut()], { optionValues: { PUT: -150 } }).book
        expect(priced.unrealizedPL).toBe(50)
        expect(priced).not.toHaveProperty('unrealizedUnpricedPositions')
    })

    test('positions without a loss limit are counted, as no total contains them', () => {
        const { book, open } = snapshot([shortPut(), nakedCall()])
        expect(book).toMatchObject({ collateralAtRisk: 9800, unlimitedRiskPositions: 1 })
        expect(open.find((row: { ticker: string }) => row.ticker === 'BBB')).toMatchObject({ unlimited: true })
        expect(snapshot([shortPut()]).book).not.toHaveProperty('unlimitedRiskPositions')
    })
})

describe('the prompts', () => {
    test('explain every figure whose name can mislead', () => {
        for (const field of ['capital', 'unlimited', 'collateralAtRisk', 'unlimitedRiskPositions', 'cash', 'pendingPremium', 'unrealizedPL',
            'unrealizedUnpricedPositions', 'annualizedReturnOnCollateralPct', 'maxDrawdown', 'expectancy', 'profitFactor', 'feesPctOfGross',
            'avgProfitCapturePct', 'basisPerShare', 'callToStrikePct', 'coverage', 'kind', 'rolled', 'earnings', 'CSP', 'BPS', 'PMCC']) {
            expect(COACH_SYSTEM_PROMPT, field).toMatch(new RegExp(`\\b${field}\\b`))
        }
    })

    test('ask only for what the snapshot has', () => {
        // Only the average loss is sent, never the largest one.
        expect(buildCoachRequestPrompt('risk_check', '')).not.toMatch(/largest realized loss/i)
        expect(buildCoachRequestPrompt('risk_check', '')).toMatch(/unlimited/)
    })

    test('a drop in volatility after earnings is not called a risk of a short option', () => {
        expect(buildCoachRequestPrompt('watchlist_scan', '')).not.toMatch(/IV-crush risk/i)
    })
})

describe('Ask Coach about a position', () => {
    const input = (extra: Partial<TickerContextInput> = {}): TickerContextInput => ({
        ticker: 'BBB', now: new Date('2026-12-22T18:00:00Z'), prices: {}, previousClose: null, metrics: null, signals: null,
        earningsSurprises: null, upcomingEarningsDate: null, trade: null, tradeClosed: false, tradeQuote: null, watchlistEntry: null, aiRead: null, ...extra
    })
    const quote = { netMark: 1.5, liquidationMark: 1.6, marketValue: -150, unrealizedPL: -50, legs: [], capturedAt: '2026-12-22T17:59:00Z' }

    test('says when the loss has no limit', () => {
        const [naked, put] = [nakedCall(), shortPut()].map(row => createContext().enrichTradeData(row))
        expect(buildTickerContext(input({ trade: naked })).position).toMatchObject({ capitalAtRisk: null, unlimitedRisk: true })
        expect(buildTickerContext(input({ trade: put })).position).toMatchObject({ capitalAtRisk: 9800, unlimitedRisk: null })
    })

    test('mentions the quote only when there is one', () => {
        const row = shortPut()
        const ask = (tradeQuote: TickerContextInput['tradeQuote']) => buildPositionAskQuestion(buildTickerContext(input({ trade: row, tradeQuote }))).request
        expect(ask(quote)).toContain('quote.unrealizedPL')
        expect(ask(null)).not.toContain('quote.unrealizedPL')
        expect(ask(null)).toMatch(/no current option price/i)
    })
})

test('AI Read grades the setup, not the direction of the stock', () => {
    expect(Object.keys(AI_READ_QUESTIONS.read.criteria)).toEqual(['favorable', 'neutral', 'unfavorable'])
    const view = toAIReadView({
        engine: 'jev', calibrated: true, model: 'm', usage: { inputTokens: 1, outputTokens: 0, costUsd: null },
        answers: { read: { type: 'choice', choice: 'unfavorable', confidence: 0.8, probabilities: { favorable: 0.1, neutral: 0.1, unfavorable: 0.8 } } }
    }, '2026-12-22')
    expect(view).toMatchObject({ grade: 'unfavorable', display: 'unfavorable' })
})

describe('the answer without AI, when a request fails', () => {
    const local = (trades: Record<string, unknown>[]) => {
        const context = createContext()
        const stats = context.stats(trades)
        const agent = new LocalInsightsAgent({
            getCapitalAtRisk: row => context.getCapitalAtRisk(row),
            formatCurrency: value => `$${Number(value).toFixed(2)}`
        })
        agent.updateContext({ stats, openTrades: stats.openTradesList })
        return agent.generateResponse('health check')
    }

    test('a position without a loss limit is named, not divided by infinity', () => {
        const text = local([shortPut(), nakedCall()])
        expect(text).not.toMatch(/Infinity|NaN/)
        expect(text).toContain('Open risk across 1 position is $9800.00')
        expect(text).toMatch(/1 position has unlimited risk/)
    })

    test('names the ticker that earned the most', () => {
        const won = trade('Long Put', [leg('BTO', 'PUT', 100, 2), leg('STC', 'PUT', 100, 5)], { id: 'WON', ticker: 'AAA' })
        const lost = trade('Long Put', [leg('BTO', 'PUT', 100, 2), leg('STC', 'PUT', 100, 1)], { id: 'LOST', ticker: 'BBB' })
        expect(local([won, lost])).toContain('AAA leads with $300.00 across 1 trade (win rate 100%)')
    })
})
