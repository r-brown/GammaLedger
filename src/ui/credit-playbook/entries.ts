// The rows of the Credit Playbook: read from the trades, filtered and sorted.

import type { CreditPlaybookEntry, LegPair } from '@types-gl/credit-playbook'
import type { LegRecord } from './table'

interface PlaybookEntriesContext {
  currentDate: Date | unknown
  creditPlaybookStatus: string
  creditPlaybookStrategies: string[]
  creditPlaybookHorizon: string
  creditPlaybookSymbol: string
  creditPlaybookSort: { key: string; direction: string }
  normalizeCreditPlaybookStrategyValue(strategy: unknown): string | null
  normalizeCreditPlaybookStrategyValue(strategy: string | null): string | null
  normalizeStatus(status: unknown): string
  isClosedStatus(status: unknown): boolean
  getDisplayStatus(trade: TradeRecord): string
  summarizeLegs(legs: unknown[]): Record<string, unknown>
  parseInteger(value: unknown, fallback: unknown, opts?: { allowNegative?: boolean }): number | null
  parseDecimal(value: unknown, fallback: unknown, opts?: { allowNegative?: boolean }): number | null
  parseDateValue(value: unknown): Date | null
  resolveCreditPlaybookOpenedAt(trade: TradeRecord, summary: Record<string, unknown>): Date | null
  deriveCreditPlaybookPrice(trade: TradeRecord): number | null
  getCapitalAtRisk(trade: TradeRecord | null | undefined): number | null
  getNetOpenOptionContracts(legs: unknown[]): number
  getSortableValue(entry: Record<string, unknown>, key: string): unknown
  compareSortableValues(a: unknown, b: unknown): number
}

export type TradeRecord = Record<string, unknown>

const SORT_LOW_VALUE = -Number.MAX_SAFE_INTEGER

const SORT_HIGH_VALUE = Number.MAX_SAFE_INTEGER

function numericSortValue(value: unknown, fallback: number): number {
    if (value === null || value === undefined || value === '') {
        return fallback;
    }
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : fallback;
}

export function isCreditStrategyTrade(this: PlaybookEntriesContext, trade: TradeRecord): boolean {
    const normalized = this.normalizeCreditPlaybookStrategyValue((trade.strategy || null) as string | null);
    return Boolean(normalized);
}

export function mapCreditTradeToEntry(this: PlaybookEntriesContext, trade: TradeRecord = {}): CreditPlaybookEntry | null {
    const ticker = ((trade.ticker || '') as string).toString().trim().toUpperCase();
    if (!ticker) {
        return null;
    }

    const strategy = this.normalizeCreditPlaybookStrategyValue((trade.strategy || null) as string | null) || ((trade.strategy || '') as string).toString().trim();
    const normalizedStatus = this.normalizeStatus(trade.status);
    const isOpen = !this.isClosedStatus(trade.status);

    const summary = this.summarizeLegs((trade.legs as unknown[]) || []);
    const openedAt = this.resolveCreditPlaybookOpenedAt(trade, summary);
    const openedDate = openedAt ? openedAt.toISOString().slice(0, 10) : '';

    const dte = this.parseInteger(trade.dte, null, { allowNegative: true });

    const expiration = summary.nextShortCallExpiration
        || summary.nearestShortCallExpiration
        || summary.latestExpiration
        || summary.earliestExpiration;
    const expirationLabel = expiration instanceof Date
        ? (expiration as Date).toISOString().slice(0, 10)
        : '';

    const netOptionContracts = this.getNetOpenOptionContracts(summary.legs as unknown[]);
    const contracts = netOptionContracts > 0
        ? netOptionContracts
        : Number(summary.openBaseContracts || summary.openContracts || 0);
    const netPremium = Number(summary.openCashFlow) || 0;
    const capitalAtRisk = this.getCapitalAtRisk(trade);
    const capitalValue = Number.isFinite(capitalAtRisk) && (capitalAtRisk as number) >= 0 ? capitalAtRisk : null;
    const plValue = Number(trade.pl);
    const roiValue = trade.roi === null ? NaN : Number(trade.roi);

    let derivedRoi: number | null = Number.isFinite(roiValue) ? roiValue : null;
    if (derivedRoi === null && Number.isFinite(plValue) && Number.isFinite(capitalValue) && (capitalValue as number) > 0) {
        derivedRoi = (plValue / (capitalValue as number)) * 100;
    }

    const currentPrice = this.deriveCreditPlaybookPrice(trade);

    const premiumPerContract = contracts > 0 ? netPremium / contracts : null;
    const capitalPerContract = Number.isFinite(capitalValue) && contracts > 0 ? (capitalValue as number) / contracts : null;

    return {
        trade,
        ticker,
        strategy: strategy || '—',
        normalizedStatus,
        status: this.getDisplayStatus(trade),
        isOpen,
        openedDate,
        openedDateValue: openedAt,
        expiration,
        expirationLabel,
        dte: Number.isFinite(dte) ? dte : null,
        premium: Number.isFinite(netPremium) ? netPremium : 0,
        capital: capitalValue,
        capitalAtRisk: capitalValue,
        premiumPerContract: Number.isFinite(premiumPerContract) ? premiumPerContract : null,
        capitalPerContract: Number.isFinite(capitalPerContract) ? capitalPerContract : null,
        contracts,
        currentPrice: Number.isFinite(currentPrice) ? currentPrice : null,
        pl: Number.isFinite(plValue) ? plValue : null,
        roi: Number.isFinite(derivedRoi) ? derivedRoi : null,
        position: strategy || ticker,
        summary
    };
}

export function resolveCreditPlaybookOpenedAt(this: PlaybookEntriesContext, trade: TradeRecord = {}, summary: Record<string, unknown> = {}): Date | null {
    const candidates = [
        this.parseDateValue(trade.openedDate),
        this.parseDateValue(trade.tradeDate),
        this.parseDateValue(trade.openDate),
        summary?.openedDate instanceof Date ? summary.openedDate as Date : null
    ];

    for (const candidate of candidates) {
        if (candidate instanceof Date && !Number.isNaN(candidate.getTime())) {
            return candidate;
        }
    }

    if (Array.isArray(trade.legs)) {
        const dates = (trade.legs as LegRecord[])
            .map((leg) => this.parseDateValue(leg?.executionDate))
            .filter((date): date is Date => date instanceof Date && !Number.isNaN(date.getTime()))
            .sort((a, b) => a.getTime() - b.getTime());
        if (dates.length > 0) {
            return dates[0];
        }
    }

    return null;
}

export function deriveCreditPlaybookPrice(this: PlaybookEntriesContext, trade: TradeRecord = {}): number | null {
    const candidates = [
        trade.currentPrice,
        trade.marketPrice,
        trade.lastPrice,
        trade.stockPrice,
        trade.underlyingPrice,
        trade.stockPriceAtEntry
    ];

    for (const candidate of candidates) {
        const parsed = this.parseDecimal(candidate, null, { allowNegative: false });
        if (Number.isFinite(parsed)) {
            return parsed;
        }
    }

    return null;
}

export function filterCreditPlaybookEntries(this: PlaybookEntriesContext, entries: CreditPlaybookEntry[] = []): CreditPlaybookEntry[] {
    const statusFilter = this.creditPlaybookStatus;
    const strategyFilters = this.creditPlaybookStrategies;
    const horizonFilter = this.creditPlaybookHorizon;
    const symbolFilter = this.creditPlaybookSymbol;
    const now = this.currentDate instanceof Date ? this.currentDate as Date : new Date();
    const dayMs = 24 * 60 * 60 * 1000;

    return entries.filter((entry) => {
        if (statusFilter === 'active' && !entry.isOpen) {
            return false;
        }
        if (statusFilter === 'closed' && entry.isOpen) {
            return false;
        }

        if (strategyFilters.length > 0) {
            const normalizedEntryStrategy = this.normalizeCreditPlaybookStrategyValue(entry.strategy);
            if (!normalizedEntryStrategy || !strategyFilters.includes(normalizedEntryStrategy)) {
                return false;
            }
        }

        if (symbolFilter && (!entry.ticker || !entry.ticker.includes(symbolFilter))) {
            return false;
        }

        if (horizonFilter !== 'all') {
            const openedAt = (entry as Record<string, unknown>).openedDateValue instanceof Date
                ? (entry as Record<string, unknown>).openedDateValue as Date
                : null;
            if (!openedAt) {
                return false;
            }

            if (horizonFilter === 'ytd') {
                if (openedAt.getUTCFullYear() !== now.getFullYear()) {
                    return false;
                }
            } else if (horizonFilter === 'mtd') {
                if (openedAt.getUTCFullYear() !== now.getFullYear() || openedAt.getUTCMonth() !== now.getMonth()) {
                    return false;
                }
            } else {
                const days = Number.parseInt(horizonFilter, 10);
                if (Number.isFinite(days)) {
                    const cutoff = new Date(now.getTime() - (days * dayMs));
                    if (openedAt < cutoff) {
                        return false;
                    }
                }
            }
        }

        return true;
    });
}

export function filterCreditPlaybookLegPairs(this: PlaybookEntriesContext, legPairs: LegPair[] = []): LegPair[] {
    const statusFilter = this.creditPlaybookStatus;
    const strategyFilters = this.creditPlaybookStrategies;
    const horizonFilter = this.creditPlaybookHorizon;
    const symbolFilter = this.creditPlaybookSymbol;
    const now = this.currentDate instanceof Date ? this.currentDate as Date : new Date();
    const dayMs = 24 * 60 * 60 * 1000;

    return legPairs.filter((pair) => {
        const isActive = Boolean(pair.isOpen || pair.isAssigned);

        if (statusFilter === 'active' && !isActive) {
            return false;
        }
        if (statusFilter === 'closed' && isActive) {
            return false;
        }
        if (strategyFilters.length > 0) {
            const normalizedPairStrategy = this.normalizeCreditPlaybookStrategyValue((pair.strategy || null) as string | null);
            if (!normalizedPairStrategy || !strategyFilters.includes(normalizedPairStrategy)) {
                return false;
            }
        }

        if (symbolFilter && (!pair.ticker || !pair.ticker.includes(symbolFilter))) {
            return false;
        }

        if (horizonFilter !== 'all') {
            const entryDate = pair.entryDate instanceof Date ? pair.entryDate as Date : null;
            if (!entryDate) {
                return false;
            }

            if (horizonFilter === 'ytd') {
                if (entryDate.getUTCFullYear() !== now.getFullYear()) {
                    return false;
                }
            } else if (horizonFilter === 'mtd') {
                if (entryDate.getUTCFullYear() !== now.getFullYear() || entryDate.getUTCMonth() !== now.getMonth()) {
                    return false;
                }
            } else {
                const days = Number.parseInt(horizonFilter, 10);
                if (Number.isFinite(days)) {
                    const cutoff = new Date(now.getTime() - (days * dayMs));
                    if (entryDate < cutoff) {
                        return false;
                    }
                }
            }
        }

        return true;
    });
}

export function applyCreditPlaybookSort(this: PlaybookEntriesContext, entries: CreditPlaybookEntry[] = []): CreditPlaybookEntry[] {
    const sortKey = this.creditPlaybookSort?.key || 'openedDate';
    const direction = this.creditPlaybookSort?.direction === 'asc' ? 'asc' : 'desc';

    return entries.slice().sort((a, b) => {
        const aVal = this.getSortableValue(a as Record<string, unknown>, sortKey);
        const bVal = this.getSortableValue(b as Record<string, unknown>, sortKey);
        const comparison = this.compareSortableValues(aVal, bVal);
        return direction === 'asc' ? comparison : -comparison;
    });
}

export function applyCreditPlaybookSortToLegPairs(this: PlaybookEntriesContext, legPairs: LegPair[] = []): LegPair[] {
    const sortKey = this.creditPlaybookSort?.key || 'entryDate';
    const direction = this.creditPlaybookSort?.direction === 'asc' ? 'asc' : 'desc';

    return legPairs.slice().sort((a, b) => {
        let aVal: unknown;
        let bVal: unknown;

        switch (sortKey) {
            case 'ticker':
                aVal = a.ticker || '';
                bVal = b.ticker || '';
                break;
            case 'strategy':
                aVal = a.strategy || '';
                bVal = b.strategy || '';
                break;
            case 'type':
                aVal = a.type || '';
                bVal = b.type || '';
                break;
            case 'strike':
                if (typeof a.strike === 'string' && a.strike.includes('/')) {
                    aVal = parseFloat(a.strike.split('/')[0]) || 0;
                } else {
                    aVal = Number(a.strike) || 0;
                }
                if (typeof b.strike === 'string' && b.strike.includes('/')) {
                    bVal = parseFloat(b.strike.split('/')[0]) || 0;
                } else {
                    bVal = Number(b.strike) || 0;
                }
                break;
            case 'status':
                // Mirrors getPairStatus: assigned < rolling < open < expired < closed.
                // `isExpired && isOpen` never held (isOpen already excludes expired),
                // so the expired bucket was unreachable before expiredWithoutClose.
                aVal = a.isAssigned ? -1 : (a.isRolling ? 0 : (a.isOpen ? 1 : (a.expiredWithoutClose ? 2 : 3)));
                bVal = b.isAssigned ? -1 : (b.isRolling ? 0 : (b.isOpen ? 1 : (b.expiredWithoutClose ? 2 : 3)));
                break;
            case 'quantity':
                aVal = numericSortValue(a.quantity, 0);
                bVal = numericSortValue(b.quantity, 0);
                break;
            case 'pricePerContract':
                aVal = numericSortValue(a.pricePerContract, 0);
                bVal = numericSortValue(b.pricePerContract, 0);
                break;
            case 'fees':
                aVal = numericSortValue(a.fees, 0);
                bVal = numericSortValue(b.fees, 0);
                break;
            case 'premium':
                aVal = numericSortValue(a.premium, 0);
                bVal = numericSortValue(b.premium, 0);
                break;
            case 'optionPL':
                aVal = numericSortValue(a.optionPL, 0);
                bVal = numericSortValue(b.optionPL, 0);
                break;
            case 'stockPL':
                aVal = numericSortValue(a.stockPL, 0);
                bVal = numericSortValue(b.stockPL, 0);
                break;
            case 'pl':
                aVal = numericSortValue(a.allInPL ?? a.pl, 0);
                bVal = numericSortValue(b.allInPL ?? b.pl, 0);
                break;
            case 'roi':
                aVal = numericSortValue(a.roi, SORT_LOW_VALUE);
                bVal = numericSortValue(b.roi, SORT_LOW_VALUE);
                break;
            case 'currentPrice':
                aVal = numericSortValue(a.currentPrice, 0);
                bVal = numericSortValue(b.currentPrice, 0);
                break;
            case 'entryDate':
                aVal = a.entryDate instanceof Date ? (a.entryDate as Date).getTime() : 0;
                bVal = b.entryDate instanceof Date ? (b.entryDate as Date).getTime() : 0;
                break;
            case 'expirationDate':
                aVal = a.expirationDate ? new Date(a.expirationDate as string).getTime() : 0;
                bVal = b.expirationDate ? new Date(b.expirationDate as string).getTime() : 0;
                break;
            case 'dte':
                aVal = numericSortValue(a.dte, SORT_HIGH_VALUE);
                bVal = numericSortValue(b.dte, SORT_HIGH_VALUE);
                break;
            case 'exitDate':
                aVal = a.exitDate instanceof Date ? (a.exitDate as Date).getTime() : 0;
                bVal = b.exitDate instanceof Date ? (b.exitDate as Date).getTime() : 0;
                break;
            case 'daysHeld':
                aVal = numericSortValue(a.daysHeld, 0);
                bVal = numericSortValue(b.daysHeld, 0);
                break;
            default:
                aVal = a[sortKey];
                bVal = b[sortKey];
        }

        const comparison = this.compareSortableValues(aVal, bVal);
        return direction === 'asc' ? comparison : -comparison;
    });
}

export function getPairStatus(pair: LegPair): { className: string; label: string } {
    if (pair.isCreditAggregate && Number(pair.openCallContracts) > 0) return { className: 'open', label: 'Open' };
    if (pair.isAssigned || pair.wasAssigned) return { className: 'assigned', label: 'Assigned' };
    if (pair.isRolling) return { className: 'rolling', label: 'Rolling' };
    // isExpired is date-only and stays true for positions closed before their
    // expiration passed — those are Closed, not Expired.
    if (pair.expiredWithoutClose) return { className: 'expired', label: 'Expired' };
    if (pair.isOpen) return { className: 'open', label: 'Open' };
    return { className: 'closed', label: 'Closed' };
}
