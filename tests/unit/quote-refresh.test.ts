// Changing the Finnhub rate limit must restart the automatic price refresh.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as priceRefreshModule from '../../src/integrations/finnhub/price-refresh'

function tracker(entries: string[]) {
    return {
        currentView: 'dashboard',
        finnhub: { maxRequestsPerMinute: 30 },
        activeQuoteEntries: new Map(entries.map(key => [key, { trade: { id: key } }])),
        quoteRefreshIntervalId: null as ReturnType<typeof setInterval> | null,
        quoteRefreshKeys: [...entries],
        quoteRefreshCursor: 0,
        autoRefreshIntervalMs: 60_000,
        computeAutoRefreshInterval: () => 2_000,
        refreshActivePositionsQuotes: vi.fn(),
        startQuoteAutoRefreshIfNeeded: priceRefreshModule.startQuoteAutoRefreshIfNeeded,
        stopQuoteAutoRefresh: priceRefreshModule.stopQuoteAutoRefresh
    }
}

describe('changing the Finnhub rate limit', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    it('keeps refreshing prices, at the new pace', () => {
        const context = tracker(['AAPL'])
        priceRefreshModule.startQuoteAutoRefreshIfNeeded.call(context as never)
        priceRefreshModule.restartQuoteRefreshWithNewRate.call(context as never)
        vi.advanceTimersByTime(4_000)
        expect(context.refreshActivePositionsQuotes).toHaveBeenCalledTimes(2)
    })

    it('starts no timer when no prices are listed', () => {
        const context = tracker([])
        priceRefreshModule.restartQuoteRefreshWithNewRate.call(context as never)
        expect(context.quoteRefreshIntervalId).toBeNull()
        expect(vi.getTimerCount()).toBe(0)
    })
})
