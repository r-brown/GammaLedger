// The current price of a ticker: which provider to ask, the cache, and reading the answer.

import { isCancelledError, PRIORITY, type RequestScheduler } from '../request-scheduler'
import type { AIStatusVariant, CachedQuoteEntry, FinnhubState, LiveQuote, NormalizedQuote, SchwabState } from '@types-gl/integrations'
import { getRequestScheduler, isRecord, QUOTE_SCOPE } from './requests'

interface PricesContext {
    finnhub: FinnhubState
    schwab: Pick<SchwabState, 'vault' | 'automaticRefresh' | 'quoteCache'>
    currentView: string
    updateFinnhubStatus(message: string, variant?: AIStatusVariant, autoClearMs?: number): void
    // Quotes
    getSchwabUnderlyingQuote(ticker: string, forceRefresh?: boolean): Promise<{ price: number; capturedAt: string; providerTimestamp: string | null }>
    getCachedQuote(ticker: string): CachedQuoteEntry | null
    setCachedQuote(ticker: string, value: NormalizedQuote): void
    enqueueFinnhubRequest(symbol: string, options?: { scope?: string; priority?: number }): Promise<NormalizedQuote>
    performFinnhubFetch(symbol: string, signal?: AbortSignal): Promise<NormalizedQuote>
}

interface FinnhubQuotePayload {
    c: number
    h: number
    l: number
    o: number
    pc: number
    t: number
    d?: number
    dp?: number
}

function readFiniteFinnhubNumber(payload: Record<string, unknown>, key: keyof FinnhubQuotePayload): number {
    const value = Number(payload[key]);
    if (!Number.isFinite(value)) {
        throw new Error(`Invalid Finnhub response: ${String(key)} must be a finite number`);
    }
    return value;
}

function parseFinnhubQuotePayload(payload: unknown): FinnhubQuotePayload {
    if (!isRecord(payload)) {
        throw new Error('Invalid response from Finnhub');
    }
    if (typeof payload.error === 'string') {
        throw new Error(payload.error);
    }

    const quote: FinnhubQuotePayload = {
        c: readFiniteFinnhubNumber(payload, 'c'),
        h: readFiniteFinnhubNumber(payload, 'h'),
        l: readFiniteFinnhubNumber(payload, 'l'),
        o: readFiniteFinnhubNumber(payload, 'o'),
        pc: readFiniteFinnhubNumber(payload, 'pc'),
        t: readFiniteFinnhubNumber(payload, 't')
    };
    if (payload.d !== undefined && payload.d !== null && payload.d !== '') {
        quote.d = readFiniteFinnhubNumber(payload, 'd');
    }
    if (payload.dp !== undefined && payload.dp !== null && payload.dp !== '') {
        quote.dp = readFiniteFinnhubNumber(payload, 'dp');
    }
    if (quote.c <= 0) {
        throw new Error('Price unavailable for symbol');
    }
    return quote;
}

export async function getCurrentPrice(
    this: PricesContext,
    ticker: string,
    {
        forceRefresh = false,
        scope = QUOTE_SCOPE.MANUAL,
        priority = PRIORITY.VISIBLE_EMPTY
    }: { forceRefresh?: boolean; scope?: string; priority?: number } = {}
): Promise<LiveQuote> {
    const symbol = (ticker || '').toString().trim().toUpperCase();
    if (!symbol) {
        throw new Error('Invalid symbol');
    }

    const schwabCached = this.schwab?.quoteCache?.get?.(symbol);
    if (schwabCached && !forceRefresh) {
        return {
            symbol,
            price: schwabCached.price,
            change: null,
            changePercent: null,
            previousClose: null,
            fetchedAt: schwabCached.capturedAt,
            provider: 'Schwab',
            providerTimestamp: schwabCached.providerTimestamp
        };
    }
    if (this.schwab?.vault
        && (forceRefresh || this.schwab?.automaticRefresh)
        && typeof this.getSchwabUnderlyingQuote === 'function') {
        try {
            const quote = await this.getSchwabUnderlyingQuote(symbol, forceRefresh);
            return {
                symbol,
                price: quote.price,
                change: null,
                changePercent: null,
                previousClose: null,
                fetchedAt: quote.capturedAt,
                provider: 'Schwab',
                providerTimestamp: quote.providerTimestamp
            };
        } catch (error) {
            if (!this.finnhub.apiKey) throw error;
        }
    }

    if (forceRefresh) {
        this.finnhub.cache.delete(symbol);
    } else {
        const cached = this.getCachedQuote(symbol);
        if (cached) {
            return cached.value;
        }
    }

    if (!this.finnhub.apiKey) {
        throw new Error('Finnhub API key missing');
    }

    const existing = this.finnhub.outstandingRequests.get(symbol);
    if (existing) {
        return existing;
    }

    const request = this.enqueueFinnhubRequest(symbol, { scope, priority })
        .then((result) => {
            this.setCachedQuote(symbol, result);
            return result;
        })
        .catch((error: unknown) => {
            // A scope cancellation (view switch) is routine housekeeping, not a
            // failure the user needs to read about.
            if (!isCancelledError(error)) {
                const message = error instanceof Error ? error.message : 'Failed to load quote.';
                this.updateFinnhubStatus(message || 'Failed to load quote.', 'error', 7000);
            }
            throw error;
        })
        .finally(() => {
            this.finnhub.outstandingRequests.delete(symbol);
        });

    this.finnhub.outstandingRequests.set(symbol, request);

    return request;
}

export function getQuoteErrorMessage(this: PricesContext, error: unknown) {
    const message = (error instanceof Error ? error.message : '').toLowerCase();
    if (!message) {
        return 'Unavailable';
    }
    if (message.includes('api key rejected')) {
        return 'API key rejected';
    }
    if (message.includes('api key')) {
        return 'Set API key';
    }
    if (message.includes('rate limit')) {
        return 'Rate limited';
    }
    if (message.includes('symbol')) {
        return 'Bad ticker';
    }
    if (message.includes('network')) {
        return 'Network error';
    }
    return 'Unavailable';
}

export function getCachedQuote(this: PricesContext, ticker: string) {
    if (!ticker) {
        return null;
    }
    const cached = this.finnhub.cache.get(ticker);
    if (!cached) {
        return null;
    }
    if (Date.now() - cached.timestamp > this.finnhub.cacheTTL) {
        this.finnhub.cache.delete(ticker);
        return null;
    }
    return cached;
}

export function setCachedQuote(this: PricesContext, ticker: string, value: NormalizedQuote) {
    if (!ticker) {
        return;
    }
    this.finnhub.cache.set(ticker, {
        value,
        timestamp: Date.now()
    });
}

/**
 * Queues one quote fetch on the shared scheduler.
 *
 * WHY NOT A PROMISE CHAIN: this used to append every request to a single
 * `finnhub.rateLimitQueue` promise whose head awaited an untimed `fetch()`.
 * One stalled connection therefore blocked every quote in the app forever —
 * cells sat at "Loading…" and no further request was ever issued. The
 * scheduler bounds each request with an abort deadline and keeps the other
 * pool lanes draining.
 */
export function enqueueFinnhubRequest(
    this: PricesContext,
    symbol: string,
    { scope = QUOTE_SCOPE.MANUAL, priority = PRIORITY.VISIBLE_EMPTY }: { scope?: string; priority?: number } = {}
): Promise<NormalizedQuote> {
    const scheduler: RequestScheduler = getRequestScheduler.call(this);
    return scheduler.submit<NormalizedQuote>({
        key: `quote:${symbol}`, scope, priority, run: (signal) => this.performFinnhubFetch(symbol, signal)
    });
}

export async function performFinnhubFetch(this: PricesContext, symbol: string, signal?: AbortSignal): Promise<NormalizedQuote> {
    const url = new URL('https://finnhub.io/api/v1/quote');
    url.searchParams.set('symbol', symbol);
    url.searchParams.set('token', String(this.finnhub.apiKey || ''));

    let response: Response;
    try {
        response = await fetch(url.toString(), { cache: 'no-store', signal });
    } catch (error) {
        // Re-throw abort/timeout unchanged so the scheduler can retry or the
        // caller can tell cancellation apart from a genuine network failure.
        if ((error as { name?: string })?.name === 'AbortError' || isCancelledError(error)) {
            throw error;
        }
        throw new Error('Network error fetching price');
    }

    if (!response.ok) {
        throw new Error(response.status === 429
            ? 'Finnhub rate limit exceeded. Please wait.'
            : response.status === 401 || response.status === 403
                ? 'Finnhub API key rejected'
                : 'Finnhub API error');
    }

    let payload: unknown;
    try {
        payload = await response.json();
    } catch (error) {
        throw new Error('Invalid response from Finnhub');
    }

    const quote = parseFinnhubQuotePayload(payload);
    return {
        symbol,
        price: quote.c,
        change: quote.d ?? null,
        changePercent: quote.dp ?? null,
        previousClose: quote.pc,
        open: quote.o,
        high: quote.h,
        low: quote.l,
        fetchedAt: new Date().toISOString(),
        currency: 'USD'
    };
}
