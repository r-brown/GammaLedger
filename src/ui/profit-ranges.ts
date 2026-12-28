// Closed trades and profit over a chosen period.

import { CUMULATIVE_PL_RANGES } from '@core/config'
import { todayISO } from '@utils/dates'
import type { EnrichedTrade } from '@types-gl/trade'
import type { TradeRecord } from './share-card'

interface ProfitRangesContext {
  currentDate: Date
  cumulativePLRange: string
  trades: EnrichedTrade[]
  normalizeCumulativePLRange(range: string): string
  getCumulativePLRangeWindow(range: string): { start: Date | null; end: Date | null }
  isClosedStatus(status: unknown): boolean
  isFullyRealizedTrade(trade: TradeRecord): boolean
  summarizeLegRealization(trade: EnrichedTrade): { realizedByDate: Map<string, number> }
  parseDateValue(value: unknown): Date | null
  parseDecimal(value: unknown, fallback: number): number
  formatDayLabel(date: Date): string
  formatWeekLabel(date: Date): string
  getWeekEndingFriday(date: Date): Date | null
  getWeekKey(date: Date): string
}

export interface CumulativePLSeries {
  labels: string[]
  dataPoints: number[]
  dates: Date[]
}

export function normalizeCumulativePLRange(range: unknown): string {
    const value = ((range || '') as string).toString().trim().toUpperCase();
    return CUMULATIVE_PL_RANGES.includes(value) ? value : 'ALL';
}

export function getCumulativePLRangeLabel(this: ProfitRangesContext, range: string = this.cumulativePLRange): string {
    const normalized = this.normalizeCumulativePLRange(range);
    switch (normalized) {
        case '7D':
            return 'Last 7 Days';
        case 'MTD':
            return 'Month to Date';
        case '1M':
            return 'Last 30 Days';
        case '3M':
            return 'Last 3 Months';
        case 'YTD':
            return 'Year to Date';
        case '1Y':
            return 'Last 12 Months';
        case 'ALL':
        default:
            return 'All Time';
    }
}

export function getClosedTradesInRange(this: ProfitRangesContext, range: string = this.cumulativePLRange): EnrichedTrade[] {
    const { start, end } = this.getCumulativePLRangeWindow(range);
    const closedTrades = this.trades.filter(trade => this.isFullyRealizedTrade(trade));

    if (!start && !end) {
        return closedTrades;
    }

    return closedTrades.filter(trade => {
        // Assigned trades may have closedDate empty — fall back to openedDate so
        // the realized option premium still lands in the correct time bucket.
        const exitDateRaw = this.parseDateValue(trade.closedDate as unknown)
            ?? this.parseDateValue(trade.openedDate as unknown);
        if (!exitDateRaw) {
            return false;
        }
        // Date-only strings ('YYYY-MM-DD') parse as UTC midnight; flooring
        // with local setHours would shift them to the previous day in
        // UTC-negative timezones. Rebuild the calendar date from UTC parts so
        // it compares correctly against the local-midnight range window.
        const exitDate = new Date(
            exitDateRaw.getUTCFullYear(), exitDateRaw.getUTCMonth(), exitDateRaw.getUTCDate());

        if (start && exitDate < start) {
            return false;
        }
        if (end && exitDate > end) {
            return false;
        }
        return true;
    });
}

/**
 * Everything realized inside a range, each amount on its own day, also from trades that are still
 * open. The performance chart and the Ticker P&L table add up the same amounts.
 */
export function getRealizedPLInRange(this: ProfitRangesContext, range: string): number {
    const { start, end } = this.getCumulativePLRangeWindow(range);
    const first = start ? todayISO(start) : '';
    const last = end ? todayISO(end) : '9999-12-31';
    let total = 0;
    for (const trade of this.trades) {
        for (const [date, amount] of this.summarizeLegRealization(trade).realizedByDate) {
            if (date >= first && date <= last) total += amount;
        }
    }
    return total;
}

export function getCumulativePLRangeWindow(this: ProfitRangesContext, range: string): { start: Date | null; end: Date | null } {
    const normalized = this.normalizeCumulativePLRange(range);
    if (normalized === 'ALL') {
        return { start: null, end: null };
    }

    const end = new Date(this.currentDate);
    end.setHours(23, 59, 59, 999);

    let start: Date | null = new Date(this.currentDate);
    start.setHours(0, 0, 0, 0);

    switch (normalized) {
        case '7D':
            start = new Date(end);
            start.setDate(start.getDate() - 6);
            start.setHours(0, 0, 0, 0);
            break;
        case 'MTD':
            start = new Date(end.getFullYear(), end.getMonth(), 1);
            break;
        case '1M':
            start = new Date(end);
            start.setDate(start.getDate() - 30);
            start.setHours(0, 0, 0, 0);
            break;
        case '3M':
            start = new Date(end);
            start.setMonth(start.getMonth() - 3);
            start.setHours(0, 0, 0, 0);
            break;
        case 'YTD':
            start = new Date(end.getFullYear(), 0, 1);
            break;
        case '1Y':
            start = new Date(end);
            start.setFullYear(start.getFullYear() - 1);
            start.setHours(0, 0, 0, 0);
            break;
        default:
            start = null;
            break;
    }

    if (start && start > end) {
        return { start: null, end };
    }

    return { start, end };
}

export function computeCumulativePLSeries(this: ProfitRangesContext, range: string = this.cumulativePLRange): CumulativePLSeries | null {
    const closedTrades = this.trades
        .filter(trade => this.isClosedStatus(trade.status) && trade.closedDate);

    if (closedTrades.length === 0) {
        return null;
    }

    const dayMs = 24 * 60 * 60 * 1000;
    const toStartOfDay = (date: Date): Date | null => {
        if (!(date instanceof Date)) {
            return null;
        }
        const normalized = new Date(date);
        normalized.setHours(0, 0, 0, 0);
        return normalized;
    };
    const toISODate = (date: Date): string => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    const dailyPL = new Map<string, number>();
    let earliestDate: Date | null = null;
    let latestDate: Date | null = null;

    closedTrades.forEach(trade => {
        const exitDateRaw = this.parseDateValue(trade.closedDate as unknown);
        if (!exitDateRaw) {
            return;
        }

        const exitDate = toStartOfDay(exitDateRaw);
        if (!exitDate) {
            return;
        }

        const plValue = this.parseDecimal(trade.pl, 0);
        const normalizedPL = Number.isFinite(plValue) ? plValue : 0;
        const key = toISODate(exitDate);
        dailyPL.set(key, (dailyPL.get(key) || 0) + normalizedPL);

        if (!earliestDate || exitDate < earliestDate) {
            earliestDate = new Date(exitDate);
        }
        if (!latestDate || exitDate > latestDate) {
            latestDate = new Date(exitDate);
        }
    });

    if (!earliestDate || !latestDate) {
        return null;
    }

    const cumulativeByDate = new Map<string, number>();
    const fullDailySeries: Array<{ date: Date; value: number }> = [];
    let cumulativePL = 0;
    const cursor = new Date(earliestDate);

    while (cursor.getTime() <= (latestDate as Date).getTime()) {
        const current = new Date(cursor);
        const key = toISODate(current);
        const dayPL = dailyPL.get(key) || 0;
        cumulativePL += dayPL;
        cumulativeByDate.set(key, cumulativePL);
        fullDailySeries.push({ date: current, value: cumulativePL });
        cursor.setDate(cursor.getDate() + 1);
    }

    const normalizedRange = this.normalizeCumulativePLRange(range);
    let { start, end } = this.getCumulativePLRangeWindow(normalizedRange);

    let startDay = start ? toStartOfDay(start) : null;
    let endDay = end ? toStartOfDay(end) : null;

    if (!startDay || startDay < (earliestDate as Date)) {
        startDay = new Date(earliestDate as Date);
    }
    if (!endDay || endDay > (latestDate as Date)) {
        endDay = new Date(latestDate as Date);
    }

    if (startDay > endDay) {
        return null;
    }

    const includedDaily = fullDailySeries.filter(entry => entry.date >= startDay! && entry.date <= endDay!);
    if (!includedDaily.length) {
        return null;
    }

    const daySpan = Math.floor((endDay.getTime() - startDay.getTime()) / dayMs) + 1;
    const useDailyStep = daySpan < 7;

    const firstIncludedDate = includedDaily[0].date;
    const baselineProbe = new Date(firstIncludedDate);
    baselineProbe.setDate(baselineProbe.getDate() - 1);
    const baselineKey = toISODate(baselineProbe);
    const baseline = cumulativeByDate.get(baselineKey) ?? 0;

    if (useDailyStep) {
        const labels = includedDaily.map(entry => this.formatDayLabel(entry.date));
        const dataPoints = includedDaily.map(entry => {
            const adjusted = entry.value - baseline;
            return Math.abs(adjusted) < 1e-9 ? 0 : adjusted;
        });
        const dates = includedDaily.map(entry => new Date(entry.date));

        return { labels, dataPoints, dates };
    }

    const weeklyMap = new Map<string, { weekEnding: Date; entry: { date: Date; value: number } }>();
    includedDaily.forEach(entry => {
        const weekEnding = this.getWeekEndingFriday(entry.date);
        if (!weekEnding) {
            return;
        }

        const key = this.getWeekKey(weekEnding);
        const existing = weeklyMap.get(key);
        if (!existing || entry.date > existing.entry.date) {
            weeklyMap.set(key, { weekEnding: new Date(weekEnding), entry });
        }
    });

    const weeklyEntries = Array.from(weeklyMap.values())
        .sort((a, b) => a.entry.date.getTime() - b.entry.date.getTime());

    if (!weeklyEntries.length) {
        return null;
    }

    const labels = weeklyEntries.map(item => this.formatWeekLabel(item.weekEnding));
    const dataPoints = weeklyEntries.map(item => {
        const adjusted = item.entry.value - baseline;
        return Math.abs(adjusted) < 1e-9 ? 0 : adjusted;
    });
    const dates = weeklyEntries.map(item => new Date(item.weekEnding));

    return { labels, dataPoints, dates };
}
