// Calls to Finnhub: rate limit, priorities, and which view a request is for.

import { DEFAULT_FINNHUB_RATE_LIMIT } from '@core/config'
import { createRequestScheduler, type RequestScheduler } from '../request-scheduler'
import type { FinnhubState } from '@types-gl/integrations'

interface FinnhubRequestsContext {
    finnhub: FinnhubState
    currentView: string
}

/**
 * Cancellation groups for outbound Finnhub work. Every request carries one so
 * that switching away from a view can drop the requests that view asked for —
 * the free tier is 60 calls/minute and a hidden table must not spend them.
 */
export const QUOTE_SCOPE = {
    ACTIVE_POSITIONS: 'active-positions',
    ASSIGNED_POSITIONS: 'assigned-positions',
    CREDIT_PLAYBOOK: 'credit-playbook',
    WATCHLIST: 'watchlist',
    /** User-initiated and view-independent (form lookups, expanded row detail). */
    MANUAL: 'manual',
    /** Background enrichment: earnings, metrics, profiles, market status. */
    ENRICHMENT: 'enrichment'
} as const;

export type QuoteScope = typeof QUOTE_SCOPE[keyof typeof QUOTE_SCOPE];

/** Which view has to be open for a scope's requests to be worth spending on. */
export const SCOPE_REQUIRED_VIEW: Record<string, string> = {
    [QUOTE_SCOPE.ACTIVE_POSITIONS]: 'dashboard',
    [QUOTE_SCOPE.ASSIGNED_POSITIONS]: 'dashboard',
    [QUOTE_SCOPE.CREDIT_PLAYBOOK]: 'credit-playbook',
    [QUOTE_SCOPE.WATCHLIST]: 'watchlist'
};

/**
 * True when `scope`'s view is on screen. MANUAL and ENRICHMENT are never
 * view-bound: the user asked for those directly, or they feed data the whole
 * app reads from cache.
 */
export function isQuoteScopeVisible(this: FinnhubRequestsContext, scope: string): boolean {
    const requiredView = SCOPE_REQUIRED_VIEW[scope];
    if (!requiredView) return true;
    return this.currentView === requiredView;
}

/**
 * The shared request governor: priority queue + sliding-window rate limiter +
 * bounded concurrency + per-request timeout. Created lazily so existing
 * constructor wiring stays untouched, and re-synced with the user's configured
 * rate limit on every access (it is the single source of truth for the budget).
 */
export function getRequestScheduler(this: FinnhubRequestsContext): RequestScheduler {
    if (!this.finnhub.scheduler) {
        this.finnhub.scheduler = createRequestScheduler({
            maxConcurrent: 4,
            requestTimeoutMs: 10_000,
            maxRetries: 1,
            retryDelayMs: 750,
            maxRequestsPerWindow: Number(this.finnhub.maxRequestsPerMinute) || DEFAULT_FINNHUB_RATE_LIMIT
        });
    } else {
        this.finnhub.scheduler.setRateLimit(
            Number(this.finnhub.maxRequestsPerMinute) || DEFAULT_FINNHUB_RATE_LIMIT
        );
    }
    return this.finnhub.scheduler;
}

/**
 * Shared transport for the non-quote endpoints. Wrapping them in the scheduler
 * keeps the rate-limit budget honest (they draw on the same 60/minute) and,
 * more importantly, gives every one of them the abort deadline they previously
 * lacked — an untimed fetch here used to hang forever with no way out.
 */
export async function fetchFinnhubJson(
    this: FinnhubRequestsContext,
    url: string,
    key: string,
    scope: string,
    priority: number
): Promise<unknown> {
    const scheduler: RequestScheduler = getRequestScheduler.call(this);
    return scheduler.submit<unknown>({ key, scope, priority, run: async (signal) => {
        const response = await fetch(url, { cache: 'no-store', signal });
        if (!response.ok) {
            throw new Error(response.status === 429
                ? 'Finnhub rate limit exceeded. Please wait.'
                : response.status === 401 || response.status === 403
                    ? 'Finnhub API key rejected'
                    : `Finnhub API error (${response.status})`);
        }
        return response.json();
    } });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
