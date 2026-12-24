// Company facts: earnings, dividends, metrics, profile, ratings and news.

import { PRIORITY } from '../request-scheduler'
import { toFiniteNumber } from '@utils/formatting'
import type {
    FinnhubState,
    EarningsCalendarEntry,
    StockMetrics,
    DividendCalendarEntry,
    CompanyProfile,
    EarningsSurprise,
    SignalsData,
    RecommendationTrend,
    NewsItem,
    InsiderTransaction
} from '@types-gl/integrations'
import { fetchFinnhubJson, isRecord, QUOTE_SCOPE } from './requests'
import { todayISO } from '@utils/dates'

interface CompanyDataContext {
    finnhub: FinnhubState
    earningsMap: Map<string, EarningsCalendarEntry>
    currentView: string
}

export async function fetchEarningsCalendar(
    this: CompanyDataContext,
    tickers: string[],
    toDate: string
): Promise<void> {
    const apiKey = this.finnhub?.apiKey;
    if (!apiKey || !tickers.length) return;

    const from = todayISO(new Date()); // "YYYY-MM-DD"
    const url = new URL('https://finnhub.io/api/v1/calendar/earnings');
    url.searchParams.set('from', from);
    url.searchParams.set('to', toDate);
    url.searchParams.set('token', String(apiKey));

    try {
        const data: unknown = await fetchFinnhubJson.call(
            this, url.toString(), `earnings-calendar:${from}:${toDate}`,
            QUOTE_SCOPE.ENRICHMENT, PRIORITY.BACKGROUND
        );
        if (
            !data ||
            typeof data !== 'object' ||
            !Array.isArray((data as Record<string, unknown>).earningsCalendar)
        ) {
            console.warn('[Finnhub] unexpected earnings calendar response shape');
            return;
        }
        const events = (data as { earningsCalendar: unknown[] }).earningsCalendar;
        const tickerSet = new Set(tickers.map(t => t.toUpperCase()));

        for (const event of events) {
            if (!event || typeof event !== 'object') continue;
            const e = event as Record<string, unknown>;
            const symbol = typeof e.symbol === 'string' ? e.symbol.toUpperCase() : null;
            const date = typeof e.date === 'string' ? e.date : null;
            if (!symbol || !date || !tickerSet.has(symbol)) continue;
            // Keep earliest upcoming date per ticker
            const existing = this.earningsMap.get(symbol);
            if (!existing || date < existing.date) {
                this.earningsMap.set(symbol, {
                    date,
                    hour: typeof e.hour === 'string' ? e.hour : '',
                    quarter: toFiniteNumber(e.quarter),
                    year: toFiniteNumber(e.year),
                    epsEstimate: toFiniteNumber(e.epsEstimate),
                });
            }
        }
    } catch (error) {
        console.warn('[Finnhub] failed to fetch earnings calendar:', error);
    }
}

/**
 * Next earnings date for ONE ticker (calendar/earnings?symbol=…). The market-wide calendar above
 * can come back capped in busy weeks and silently miss names; the per-symbol query doesn't.
 * Resolves to the entry (or null when none falls in the window) and records it in earningsMap,
 * replacing whatever the market-wide calendar had. Rejects when the request itself failed.
 */
export async function fetchEarningsDate(
    this: CompanyDataContext,
    ticker: string,
    toDate: string
): Promise<EarningsCalendarEntry | null> {
    const apiKey = this.finnhub?.apiKey;
    const symbol = ticker.trim().toUpperCase();
    if (!apiKey) throw new Error('Finnhub API key missing');

    const from = todayISO(new Date());
    const url = new URL('https://finnhub.io/api/v1/calendar/earnings');
    url.searchParams.set('from', from);
    url.searchParams.set('to', toDate);
    url.searchParams.set('symbol', symbol);
    url.searchParams.set('token', String(apiKey));

    const data: unknown = await fetchFinnhubJson.call(
        this, url.toString(), `earnings-date:${symbol}:${from}:${toDate}`,
        QUOTE_SCOPE.MANUAL, PRIORITY.IMMEDIATE
    );
    if (!data || typeof data !== 'object' || !Array.isArray((data as Record<string, unknown>).earningsCalendar)) {
        throw new Error('Unexpected earnings calendar response');
    }
    let best: EarningsCalendarEntry | null = null;
    for (const event of (data as { earningsCalendar: unknown[] }).earningsCalendar) {
        if (!event || typeof event !== 'object') continue;
        const e = event as Record<string, unknown>;
        const date = typeof e.date === 'string' ? e.date : null;
        if (!date || date < from || (typeof e.symbol === 'string' && e.symbol.toUpperCase() !== symbol)) continue;
        if (!best || date < best.date) {
            best = { date, hour: typeof e.hour === 'string' ? e.hour : '', quarter: toFiniteNumber(e.quarter), year: toFiniteNumber(e.year), epsEstimate: toFiniteNumber(e.epsEstimate) };
        }
    }
    const map = this.earningsMap;
    if (best) map.set(symbol, best);
    else map.delete(symbol);
    return best;
}

export async function fetchStockMetrics(
    this: CompanyDataContext,
    ticker: string
): Promise<StockMetrics | null> {
    const apiKey = this.finnhub?.apiKey;
    if (!apiKey) return null;

    const url = new URL('https://finnhub.io/api/v1/stock/metric');
    url.searchParams.set('symbol', ticker.toUpperCase());
    url.searchParams.set('metric', 'all');
    url.searchParams.set('token', String(apiKey));

    try {
        const data: unknown = await fetchFinnhubJson.call(
            this, url.toString(), `metric:${ticker.toUpperCase()}`,
            QUOTE_SCOPE.MANUAL, PRIORITY.IMMEDIATE
        );
        if (!data || typeof data !== 'object') return null;

        const raw = data as Record<string, unknown>;
        // BUG FIX: series is at data.series, NOT data.metric.series
        const m = (raw.metric ?? {}) as Record<string, unknown>;
        const seriesRoot = (raw.series ?? {}) as Record<string, unknown>;
        const annual = (seriesRoot.annual ?? {}) as Record<string, unknown>;

        function parseSeriesArray(arr: unknown): { period: string; v: number }[] {
            if (!Array.isArray(arr)) return [];
            return arr
                .filter(item => item && typeof item === 'object')
                .map(item => {
                    const i = item as Record<string, unknown>;
                    return { period: String(i.period ?? ''), v: toFiniteNumber(i.v) };
                })
                .filter((item): item is { period: string; v: number } => item.v !== null)
                .sort((a, b) => a.period.localeCompare(b.period)); // Finnhub sends the newest year first
        }

        const cachedEntry = this.finnhub?.cache?.get(ticker.toUpperCase());
        // Cached quotes are normalized (`price`), not raw Finnhub keys (`c`).
        const currentPrice = toFiniteNumber(cachedEntry?.value?.price);

        return {
            currentPrice,
            beta: toFiniteNumber(m['beta']),
            marketCap: toFiniteNumber(m['marketCapitalization']),
            vol3MonthStd: toFiniteNumber(m['3MonthADReturnStd']),
            return5Day: toFiniteNumber(m['5DayPriceReturnDaily']),
            return13Week: toFiniteNumber(m['13WeekPriceReturnDaily']),
            return52Week: toFiniteNumber(m['52WeekPriceReturnDaily']),
            week52High: toFiniteNumber(m['52WeekHigh']),
            week52Low: toFiniteNumber(m['52WeekLow']),
            week52HighDate: typeof m['52WeekHighDate'] === 'string' ? m['52WeekHighDate'] : null,
            week52LowDate: typeof m['52WeekLowDate'] === 'string' ? m['52WeekLowDate'] : null,
            vol10DayAvg: toFiniteNumber(m['10DayAverageTradingVolume']),
            vol3MonthAvg: toFiniteNumber(m['3MonthAverageTradingVolume']),
            priceRelToSP500_13W: toFiniteNumber(m['priceRelativeToS&P50013WeekPriceReturn']) ?? toFiniteNumber(m['priceRelativeToS&P50013Week']),
            peTTM: toFiniteNumber(m['peBasicExclExtraTTM']) ?? toFiniteNumber(m['peNormalizedAnnual']),
            epsTTM: toFiniteNumber(m['epsTTM']) ?? toFiniteNumber(m['epsBasicExclExtraItemsTTM']),
            forwardPE: toFiniteNumber(m['forwardPE']),
            forwardPEG: toFiniteNumber(m['forwardPEG']),
            pfcfTTM: toFiniteNumber(m['pfcfShareTTM']),
            evFCF: toFiniteNumber(m['currentEv/freeCashFlowTTM']),
            evEbitda: toFiniteNumber(m['evEbitdaTTM']),
            grossMarginTTM: toFiniteNumber(m['grossMarginTTM']),
            operatingMarginTTM: toFiniteNumber(m['operatingMarginTTM']),
            netMarginTTM: toFiniteNumber(m['netProfitMarginTTM']),
            fcfMarginLatest: null,
            roeTTM: toFiniteNumber(m['roeTTM']),
            revenueGrowthYoY: toFiniteNumber(m['revenueGrowthTTMYoy']),
            epsGrowthYoY: toFiniteNumber(m['epsGrowthTTMYoy']),
            currentRatio: toFiniteNumber(m['currentRatioQuarterly']) ?? toFiniteNumber(m['currentRatioAnnual']),
            netDebtToEquity: toFiniteNumber(m['netDebtToTotalEquityAnnual']),
            debtToEquity: toFiniteNumber(m['totalDebt/totalEquityQuarterly']) ?? toFiniteNumber(m['totalDebt/totalEquityAnnual']),
            interestCoverage: toFiniteNumber(m['netInterestCoverageTTM']) ?? toFiniteNumber(m['netInterestCoverageAnnual']),
            epsAnnual: parseSeriesArray(annual['eps']),
            peAnnualSeries: parseSeriesArray(annual['pe']),
            grossMarginSeries: parseSeriesArray(annual['grossMargin']),
            fcfMarginSeries: parseSeriesArray(annual['fcfMargin']),
        };
    } catch (error) {
        console.warn(`[Finnhub] failed to fetch stock metrics for ${ticker}:`, error);
        return null;
    }
}

export function getEarningsDateForTrade(
    this: CompanyDataContext,
    trade: Record<string, unknown>
): EarningsCalendarEntry | null {
    const ticker = typeof trade.ticker === 'string' ? trade.ticker.toUpperCase() : null;
    const expiration = typeof trade.expirationDate === 'string' ? trade.expirationDate : null;
    if (!ticker || !expiration) return null;
    const entry = this.earningsMap.get(ticker);
    if (!entry) return null;
    return entry.date <= expiration ? entry : null;
}

export async function fetchDividendCalendar(
    this: CompanyDataContext,
    fromYYYYMMDD: string,
    toYYYYMMDD: string
): Promise<DividendCalendarEntry[]> {
    const apiKey = this.finnhub?.apiKey;
    if (!apiKey) return [];

    const url = new URL('https://finnhub.io/api/v1/calendar/dividend');
    url.searchParams.set('from', fromYYYYMMDD);
    url.searchParams.set('to', toYYYYMMDD);
    url.searchParams.set('token', String(apiKey));

    try {
        const data = await fetchFinnhubJson.call(
            this, url.toString(), `dividend:${fromYYYYMMDD}:${toYYYYMMDD}`,
            QUOTE_SCOPE.ENRICHMENT, PRIORITY.BACKGROUND
        );
        if (!isRecord(data) || !Array.isArray(data.calendar)) return [];
        return data.calendar.filter(isRecord).flatMap(({ symbol, date }) =>
            typeof symbol === 'string' && typeof date === 'string' ? [{ symbol, date }] : []);
    } catch (error) {
        console.warn(`[Finnhub] failed to fetch dividend calendar:`, error);
        return [];
    }
}

export async function fetchCompanyProfile(
    this: CompanyDataContext,
    ticker: string
): Promise<CompanyProfile | null> {
    const apiKey = this.finnhub?.apiKey;
    if (!apiKey) return null;

    const url = new URL('https://finnhub.io/api/v1/stock/profile2');
    url.searchParams.set('symbol', ticker.toUpperCase());
    url.searchParams.set('token', String(apiKey));

    try {
        const data: unknown = await fetchFinnhubJson.call(
            this, url.toString(), `profile:${ticker.toUpperCase()}`,
            QUOTE_SCOPE.MANUAL, PRIORITY.IMMEDIATE
        );
        if (!data || typeof data !== 'object') return null;
        const d = data as Record<string, unknown>;
        const name = typeof d.name === 'string' ? d.name : '';
        if (!name) return null;
        return {
            name,
            industry: typeof d.finnhubIndustry === 'string' ? d.finnhubIndustry : '',
            logo: typeof d.logo === 'string' ? d.logo : '',
            exchange: typeof d.exchange === 'string' ? d.exchange : '',
        };
    } catch (error) {
        console.warn(`[Finnhub] failed to fetch company profile for ${ticker}:`, error);
        return null;
    }
}

export async function fetchEarningsSurprise(
    this: CompanyDataContext,
    ticker: string
): Promise<EarningsSurprise[] | null> {
    const apiKey = this.finnhub?.apiKey;
    if (!apiKey) return null;

    const url = new URL('https://finnhub.io/api/v1/stock/earnings');
    url.searchParams.set('symbol', ticker.toUpperCase());
    url.searchParams.set('token', String(apiKey));

    try {
        const data: unknown = await fetchFinnhubJson.call(
            this, url.toString(), `earnings-surprise:${ticker.toUpperCase()}`,
            QUOTE_SCOPE.MANUAL, PRIORITY.IMMEDIATE
        );
        if (!Array.isArray(data) || data.length === 0) return null;

        return (data as Record<string, unknown>[])
            .filter(item => item && typeof item === 'object')
            .slice(0, 4)
            .map(item => ({
                period: typeof item.period === 'string' ? item.period : '',
                quarter: Number(item.quarter) || 0,
                year: Number(item.year) || 0,
                actual: toFiniteNumber(item.actual),
                estimate: toFiniteNumber(item.estimate),
                surprisePercent: toFiniteNumber(item.surprisePercent),
            }));
    } catch (error) {
        console.warn(`[Finnhub] failed to fetch earnings for ${ticker}:`, error);
        return null;
    }
}

export async function fetchSignalsData(
    this: CompanyDataContext,
    ticker: string
): Promise<SignalsData | null> {
    const apiKey = this.finnhub?.apiKey;
    if (!apiKey) return null;

    const sym = ticker.toUpperCase();
    const token = String(apiKey);
    const today = todayISO(new Date());
    const from30d = todayISO(new Date(Date.now() - 30 * 86_400_000));

    // Recommendation
    const recUrl = new URL('https://finnhub.io/api/v1/stock/recommendation')
    recUrl.searchParams.set('symbol', sym)
    recUrl.searchParams.set('token', token)

    // News
    const newsUrl = new URL('https://finnhub.io/api/v1/company-news')
    newsUrl.searchParams.set('symbol', sym)
    newsUrl.searchParams.set('from', from30d)
    newsUrl.searchParams.set('to', today)
    newsUrl.searchParams.set('token', token)

    // Insider transactions
    const insiderUrl = new URL('https://finnhub.io/api/v1/stock/insider-transactions')
    insiderUrl.searchParams.set('symbol', sym)
    insiderUrl.searchParams.set('token', token)

    // IMMEDIATE, not BACKGROUND: the user expanded this row and is watching a
    // spinner. The dashboard's quote polling occupies the whole per-minute
    // budget at the default rate, so a lower priority here would leave the panel
    // waiting behind up to a minute of routine re-polls.
    const [recResult, newsResult, insiderResult] = await Promise.allSettled([
        fetchFinnhubJson.call(this, recUrl.toString(), `recommendation:${sym}`, QUOTE_SCOPE.MANUAL, PRIORITY.IMMEDIATE),
        fetchFinnhubJson.call(this, newsUrl.toString(), `news:${sym}`, QUOTE_SCOPE.MANUAL, PRIORITY.IMMEDIATE),
        fetchFinnhubJson.call(this, insiderUrl.toString(), `insider:${sym}`, QUOTE_SCOPE.MANUAL, PRIORITY.IMMEDIATE),
    ]);

    // Recommendation — results[0] is the most recent period
    let recommendation: RecommendationTrend | null = null;
    if (recResult.status === 'fulfilled' && Array.isArray(recResult.value) && recResult.value.length > 0) {
        const r = recResult.value[0] as Record<string, unknown>;
        recommendation = {
            period: typeof r.period === 'string' ? r.period : '',
            strongBuy: Number(r.strongBuy) || 0,
            buy: Number(r.buy) || 0,
            hold: Number(r.hold) || 0,
            sell: Number(r.sell) || 0,
            strongSell: Number(r.strongSell) || 0,
        };
    }

    // News — up to 5 items sorted newest first
    let news: NewsItem[] = [];
    if (newsResult.status === 'fulfilled' && Array.isArray(newsResult.value)) {
        news = (newsResult.value as Record<string, unknown>[])
            .filter(item => item && typeof item === 'object')
            .sort((a, b) => Number(b.datetime ?? 0) - Number(a.datetime ?? 0))
            .slice(0, 5)
            .map(item => ({
                headline: typeof item.headline === 'string' ? item.headline : '',
                datetime: Number(item.datetime) || 0,
                url: typeof item.url === 'string' ? item.url : '',
                source: typeof item.source === 'string' ? item.source : '',
                summary: typeof item.summary === 'string' ? item.summary : '',
            }));
    }

    // Insider transactions — up to 5 most recent
    let insiderTransactions: InsiderTransaction[] = [];
    if (insiderResult.status === 'fulfilled' && insiderResult.value && typeof insiderResult.value === 'object') {
        const data = (insiderResult.value as Record<string, unknown>).data;
        if (Array.isArray(data)) {
            insiderTransactions = (data as Record<string, unknown>[])
                .filter(item => item && typeof item === 'object')
                .sort((a, b) => String(b.filingDate ?? '').localeCompare(String(a.filingDate ?? '')))
                .slice(0, 5)
                .map(item => ({
                    transactionType: typeof item.transactionType === 'string' ? item.transactionType : '',
                    transactionCode: typeof item.transactionCode === 'string' ? item.transactionCode : null,
                    isDerivative: item.isDerivative === true,
                    name: typeof item.name === 'string' ? item.name : '',
                    share: toFiniteNumber(item.share),
                    value: toFiniteNumber(item.value),
                    filingDate: typeof item.filingDate === 'string' ? item.filingDate : '',
                }));
        }
    }

    // Return null only if every endpoint failed
    const allFailed = [recResult, newsResult, insiderResult]
        .every(r => r.status === 'rejected');
    if (allFailed) return null;

    return { recommendation, news, insiderTransactions };
}
