// src/ui/tables/assigned-positions.ts — Wave 9: Assigned positions grid rendering.
// Uses the .call(this, …) delegation pattern.

import {
  createGrid,
  type ColDef,
  type GridApi,
  type GridOptions,
  type ICellRendererParams
} from './ag-grid.js'
import { createPositionDetailPanelRenderer } from '../position-detail/panel.js'
import { type PositionDetailPanelContext } from '../position-detail/context.js'
import { sharesText } from '@trades/wheel'

type TradeRecord = Record<string, unknown>

// Union type that allows mixing regular AssignmentEntry rows with synthetic detail rows.
// AG Grid never calls column renderers for full-width (detail) rows so the omitted
// AssignmentEntry fields are safe at runtime.
export type AssignedGridRow = AssignmentEntry & { _isDetailRow?: boolean; _parentTrade?: TradeRecord }

interface AssignmentEntry {
  trade: TradeRecord
  strike: number
  premiumCollected: number
  premiumHistory: Array<{ label: string; amount: number }>
  effectiveCostBasis: number
  shares: number
  initialPutPremium: number
  callPremium: number
  longCallCost: number
  positionType: string
  assignmentCostBasis: number
  assignmentDate: string
  activeShortCalls: number
  activeShortCallDetails: Array<{ strike: number; expiration: string; contracts: number }>
  coveredShares: number
  uncoveredShares: number
  coverageStatus: string
}

interface AssignedPositionsContext extends PositionDetailPanelContext {
  latestStats: Record<string, unknown> | null
  summarizeLegRealization(trade: TradeRecord | null | undefined): { realizedCashFlow: number }
  assignedPositionsGridApi?: GridApi<AssignedGridRow> | null
  assignedPositionsStatusFilter: string
  assignedPositionsQuoteEntries?: Map<string, Record<string, unknown>>
  /** The quote entries whose prices are about to be fetched. */
  scheduledQuoteEntries?: Map<string, Record<string, unknown>> | null
  activeQuoteEntries: Map<string, Record<string, unknown>>
  expandedAssignedTradeId: string | null
  filteredAssignmentEntries: Record<string, unknown>[]
  isClosedStatus(status: unknown): boolean
  hasAssignedInventory(trade: Record<string, unknown>): boolean
  createTickerElement(ticker: unknown, className?: string, opts?: Record<string, unknown>): HTMLElement
  openTradesFilteredByTicker(ticker: unknown): void
  formatCurrency(value: unknown, opts?: Record<string, unknown>): string
  formatDate(value: unknown): string
  formatNumber(value: unknown, opts: Record<string, unknown>): string | null
  positionFormulaTooltip(wrapper: HTMLElement, tooltip: HTMLElement): void
  escapeHtml(value: string): string
  getQuoteEntryKey(trade: TradeRecord): string
  rebuildQuoteRefreshSchedule(): void
  startQuoteAutoRefreshIfNeeded(): void
  refreshAssignedPositionsQuotes(opts: { force?: boolean; immediate?: boolean; prime?: boolean }): void
  updateAssignedPositionMetrics(entry: Record<string, unknown>, quote: Record<string, unknown>): void
  getSchwabTradeQuoteKey(trade: TradeRecord): string
}

/**
 * Market value of a held position: shares at the market price, a PMCC at its option quote.
 * Null for a PMCC without one, because the share price does not value its long call.
 */
export function heldPositionValue(
    entry: { positionType: unknown; shares: number },
    sharePrice: number,
    optionValue: number | null
): number | null {
    return entry.positionType === 'pmcc' ? optionValue : sharePrice * entry.shares;
}

// Builds rowData with an optional synthetic detail row inserted after the expanded entry.
function buildAssignedRowsWithDetail(
    entries: AssignmentEntry[],
    expandedId: string | null
): AssignedGridRow[] {
    const rows: AssignedGridRow[] = [];
    for (const entry of entries) {
        rows.push(entry as AssignedGridRow);
        if (expandedId !== null && String(entry.trade.id ?? '') === expandedId) {
            rows.push({ _isDetailRow: true, _parentTrade: entry.trade } as unknown as AssignedGridRow);
        }
    }
    return rows;
}

function assignmentRowKey(entry: AssignmentEntry): string {
    return String(entry.trade.id ?? `${entry.trade.ticker || 'assigned'}-${entry.assignmentDate || ''}`)
        .replace(/[^a-zA-Z0-9_-]/g, '-');
}

function createStatusBadge(isOpen: boolean): HTMLElement {
    const statusBadge = document.createElement('span');
    statusBadge.className = `status-badge ${isOpen ? 'open' : 'closed'}`;
    statusBadge.textContent = isOpen ? 'Open' : 'Closed';
    return statusBadge;
}

function createCoverageBadge(this: AssignedPositionsContext, entry: AssignmentEntry): HTMLElement {
    const {
        trade,
        activeShortCalls,
        activeShortCallDetails,
        coveredShares,
        uncoveredShares,
        coverageStatus,
        shares
    } = entry;
    const wrapper = document.createElement('div');
    wrapper.className = 'coverage-indicator-wrapper';

    const badge = document.createElement('span');
    badge.className = 'coverage-badge';
    const isOpen = !this.isClosedStatus(trade.status);

    if (!isOpen) {
        badge.classList.add('coverage-na');
        badge.textContent = '—';
        badge.title = 'Position is closed';
    } else if (coverageStatus === 'full') {
        badge.classList.add('coverage-full');
        badge.textContent = '✓ Covered';
        const tooltipParts = [`${activeShortCalls} contract${activeShortCalls !== 1 ? 's' : ''} sold`];
        activeShortCallDetails.forEach(detail => {
            tooltipParts.push(`${detail.contracts}x ${this.formatCurrency(detail.strike)} Call exp ${this.formatDate(detail.expiration)}`);
        });
        badge.title = tooltipParts.join('\n');
    } else if (coverageStatus === 'partial') {
        badge.classList.add('coverage-partial');
        badge.textContent = 'Partial';
        badge.title = `${uncoveredShares} of ${shares} shares uncovered\n${activeShortCalls} contract${activeShortCalls !== 1 ? 's' : ''} sold (covers ${coveredShares} shares)`;
    } else {
        badge.classList.add('coverage-none');
        badge.textContent = '⚡ Uncovered';
        badge.title = `${shares} shares have no active covered call\nSell a call to collect premium and reduce cost basis`;
    }

    wrapper.appendChild(badge);
    return wrapper;
}

function pbpRow(name: string, value: string, isNeg: boolean): HTMLElement {
    const row = document.createElement('div');
    row.className = 'pbp-row';
    const n = document.createElement('span');
    n.className = 'pbp-row-name';
    n.textContent = name;
    const v = document.createElement('span');
    v.className = isNeg ? 'pbp-row-value pbp-row-value--neg' : 'pbp-row-value pbp-row-value--pos';
    v.textContent = value;
    row.appendChild(n);
    row.appendChild(v);
    return row;
}

function createPremiumRenderer(this: AssignedPositionsContext, entry: AssignmentEntry): HTMLElement {
    const {
        premiumCollected,
        premiumHistory,
        initialPutPremium,
        callPremium,
        longCallCost,
        positionType
    } = entry;

    const wrapper = document.createElement('div');
    wrapper.className = 'premium-cell-wrapper';

    const valueText = document.createElement('span');
    valueText.className = 'premium-cell-value';
    valueText.textContent = this.formatCurrency(premiumCollected);
    wrapper.appendChild(valueText);

    const hint = document.createElement('span');
    hint.className = 'premium-cell-hint';
    hint.textContent = '↗';
    hint.setAttribute('aria-hidden', 'true');
    wrapper.appendChild(hint);

    const isPmcc = positionType === 'pmcc';
    const componentRows = isPmcc
        ? [
            { name: 'LEAP Cost', value: this.formatCurrency(-Math.abs(longCallCost)), neg: true },
            { name: 'Short Calls Net', value: this.formatCurrency(callPremium), neg: callPremium < 0 }
        ]
        : [
            { name: 'Initial CSP Net', value: this.formatCurrency(initialPutPremium), neg: initialPutPremium < 0 },
            { name: 'Covered Calls Net', value: this.formatCurrency(callPremium), neg: callPremium < 0 }
        ];

    const popup = document.createElement('div');
    popup.className = 'premium-breakdown-popup';
    popup.setAttribute('role', 'tooltip');

    const header = document.createElement('div');
    header.className = 'pbp-header';
    const title = document.createElement('span');
    title.className = 'pbp-title';
    title.textContent = 'Premium Breakdown';
    const total = document.createElement('span');
    total.className = premiumCollected >= 0 ? 'pbp-total pbp-total--pos' : 'pbp-total pbp-total--neg';
    total.textContent = this.formatCurrency(premiumCollected);
    header.appendChild(title);
    header.appendChild(total);
    popup.appendChild(header);

    const compLabel = document.createElement('div');
    compLabel.className = 'pbp-section-label';
    compLabel.textContent = 'Components';
    popup.appendChild(compLabel);

    const compRows = document.createElement('div');
    compRows.className = 'pbp-rows';
    componentRows.forEach(r => compRows.appendChild(pbpRow(r.name, r.value, r.neg)));
    popup.appendChild(compRows);

    const divider = document.createElement('div');
    divider.className = 'pbp-divider';
    popup.appendChild(divider);

    const logLabel = document.createElement('div');
    logLabel.className = 'pbp-section-label';
    logLabel.textContent = 'Activity Log';
    popup.appendChild(logLabel);

    if (premiumHistory && premiumHistory.length > 0) {
        const logRows = document.createElement('div');
        logRows.className = 'pbp-rows pbp-log';
        premiumHistory.forEach(item => logRows.appendChild(pbpRow(item.label, this.formatCurrency(item.amount), item.amount < 0)));
        popup.appendChild(logRows);
    } else {
        const empty = document.createElement('div');
        empty.className = 'pbp-empty';
        empty.textContent = 'No option premium activity recorded yet.';
        popup.appendChild(empty);
    }

    document.body.appendChild(popup);

    let hideTimer: ReturnType<typeof setTimeout> | null = null;

    const show = () => {
        if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
        popup.classList.add('is-visible');
        const r = wrapper.getBoundingClientRect();
        const pw = popup.offsetWidth || 300;
        const ph = popup.offsetHeight || 200;
        let top = r.top - ph - 10;
        let left = r.left;
        if (top < 8) top = r.bottom + 10;
        if (left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
        if (left < 8) left = 8;
        popup.style.top = `${top}px`;
        popup.style.left = `${left}px`;
    };

    const hide = () => {
        hideTimer = setTimeout(() => popup.classList.remove('is-visible'), 100);
    };

    wrapper.addEventListener('mouseenter', show);
    wrapper.addEventListener('mouseleave', hide);
    popup.addEventListener('mouseenter', () => { if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; } });
    popup.addEventListener('mouseleave', hide);

    return wrapper;
}

function createQuoteDependentCell(
    className: string,
    text = '—'
): HTMLElement {
    const cell = document.createElement('div');
    cell.className = className;
    cell.textContent = text;
    return cell;
}

function ensureAssignedQuoteEntry(
    this: AssignedPositionsContext,
    entry: AssignmentEntry,
    quoteEntries: Map<string, Record<string, unknown>>
): Record<string, unknown> | null {
    const ticker = ((entry.trade.ticker || '') as string).toString().trim().toUpperCase();
    if (!ticker || !this.finnhub.apiKey) {
        return null;
    }
    const quoteKey = `assigned|${this.getQuoteEntryKey(entry.trade)}|${assignmentRowKey(entry)}`;
    // The grid draws a cell only once it can be seen, so the price is asked for then.
    scheduleAssignedQuotes.call(this, quoteEntries);
    const existing = quoteEntries.get(quoteKey);
    if (existing) {
        return existing;
    }
    const created: Record<string, unknown> = {
        trade: entry.trade,
        shares: entry.shares,
        positionType: entry.positionType,
        effectiveCostBasis: entry.effectiveCostBasis,
        key: quoteKey
    };
    quoteEntries.set(quoteKey, created);
    return created;
}

/** Fetches the prices of the rows on screen and keeps them fresh. */
function startAssignedQuotes(this: AssignedPositionsContext, quoteEntries: Map<string, Record<string, unknown>>): void {
    this.assignedPositionsQuoteEntries = quoteEntries;
    if (quoteEntries.size === 0) return;
    quoteEntries.forEach((entry, key) => this.activeQuoteEntries.set(key, entry));
    this.rebuildQuoteRefreshSchedule();
    this.startQuoteAutoRefreshIfNeeded();
    this.refreshAssignedPositionsQuotes({ prime: true });
}

/** Once for all the cells drawn together. */
function scheduleAssignedQuotes(this: AssignedPositionsContext, quoteEntries: Map<string, Record<string, unknown>>): void {
    if (this.scheduledQuoteEntries === quoteEntries) return;
    this.scheduledQuoteEntries = quoteEntries;
    setTimeout(() => {
        this.scheduledQuoteEntries = null;
        startAssignedQuotes.call(this, quoteEntries);
    }, 0);
}

function buildAssignedColumnDefs(
    this: AssignedPositionsContext,
    quoteEntries: Map<string, Record<string, unknown>>
): ColDef<AssignedGridRow>[] {
    // Realized ("earned") option premium per entry. Closed cycles have earned
    // everything they collected (a called-away short call terminates via the
    // stock leg, which the realization engine deliberately does not treat as a
    // short-call termination — so realizedCashFlow undercounts closed wheels).
    // Open cycles use the realization engine, matching the bridge convention.
    // Cached per render pass so sorting doesn't re-run the engine per cell.
    const earnedCache = new Map<TradeRecord, number>();
    const premiumEarnedOf = (entry: AssignmentEntry | undefined): number | null => {
        const trade = entry?.trade;
        if (!trade) return null;
        if (this.isClosedStatus(trade.status)) {
            const collected = Number(entry.premiumCollected);
            return Number.isFinite(collected) ? collected : 0;
        }
        if (!earnedCache.has(trade)) {
            const realized = Number(this.summarizeLegRealization(trade).realizedCashFlow);
            earnedCache.set(trade, Number.isFinite(realized) ? realized : 0);
        }
        return earnedCache.get(trade) ?? 0;
    };
    return [
        {
            colId: 'ticker',
            headerName: 'Ticker',
            width: 120,
            pinned: 'left',
            valueGetter: params => (params.data as AssignmentEntry)?.trade?.ticker || '',
            cellRenderer: (params: ICellRendererParams<AssignedGridRow>) => {
                const tickerValue = ((params.value ?? '') as string).toString().trim().toUpperCase();
                return this.createTickerElement(params.value, 'ticker-pill', {
                    behavior: 'filter',
                    onClick: (value: unknown) => this.openTradesFilteredByTicker(value),
                    title: tickerValue ? `View all trades for ${tickerValue}` : ''
                });
            },
            filter: 'agTextColumnFilter'
        },
        {
            colId: 'strategy',
            headerName: 'Strategy',
            minWidth: 180,
            flex: 1,
            valueGetter: params => (params.data as AssignmentEntry)?.trade?.strategy || '',
            valueFormatter: params => (params.value as string) || '—',
            filter: 'agTextColumnFilter'
        },
        {
            colId: 'status',
            headerName: 'Status',
            width: 105,
            valueGetter: params => {
                const entry = params.data as AssignmentEntry | undefined;
                return entry?.trade ? (this.isClosedStatus(entry.trade.status) ? 'Closed' : 'Open') : '';
            },
            cellRenderer: (params: ICellRendererParams<AssignedGridRow>) => {
                const entry = params.data as AssignmentEntry | undefined;
                return entry?.trade ? createStatusBadge(!this.isClosedStatus(entry.trade.status)) : '—';
            },
            filter: 'agTextColumnFilter'
        },
        {
            colId: 'coverage',
            headerName: 'Coverage',
            width: 145,
            valueGetter: params => (params.data as AssignmentEntry)?.coverageStatus || '',
            cellRenderer: (params: ICellRendererParams<AssignedGridRow>) => {
                const entry = params.data as AssignmentEntry | undefined;
                return entry?.trade ? createCoverageBadge.call(this, entry) : '—';
            },
            filter: 'agTextColumnFilter'
        },
        {
            colId: 'assignmentDate',
            field: 'assignmentDate',
            headerName: 'Assignment Date',
            width: 145,
            valueFormatter: params => this.formatDate(params.value),
            filter: 'agDateColumnFilter'
        },
        {
            colId: 'shares',
            field: 'shares',
            headerName: 'Shares',
            width: 105,
            valueFormatter: params => typeof params.value === 'number' ? sharesText(params.value) : String(params.value ?? '—'),
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'strike',
            field: 'strike',
            headerName: 'Strike Price',
            width: 130,
            valueFormatter: params => this.formatCurrency(params.value),
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'assignmentCostBasis',
            field: 'assignmentCostBasis',
            headerName: 'Assignment Cost Basis',
            width: 180,
            valueFormatter: params => this.formatCurrency(params.value),
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'premiumCollected',
            field: 'premiumCollected',
            headerName: 'Premium Collected',
            headerTooltip: 'Cash-basis: option credits count the moment they are sold, including still-open short calls. Hover a value for the full breakdown.',
            width: 170,
            cellRenderer: (params: ICellRendererParams<AssignedGridRow>) => {
                const entry = params.data as AssignmentEntry | undefined;
                return entry?.trade ? createPremiumRenderer.call(this, entry) : '—';
            },
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'premiumEarned',
            headerName: 'Premium Earned',
            headerTooltip: 'Realized-basis: option credits count only once the contract expires or is bought back — this is the convention behind the dashboard’s "Wheel premium" row. Equals Premium Collected once every contract in the cycle has terminated.',
            width: 160,
            valueGetter: params => premiumEarnedOf(params.data as AssignmentEntry | undefined),
            valueFormatter: params => params.value === null || params.value === undefined
                ? '—'
                : this.formatCurrency(params.value, { signed: true }),
            cellClass: params => {
                const v = Number(params.value);
                return v > 0 ? 'pl-positive' : v < 0 ? 'pl-negative' : 'pl-neutral';
            },
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'effectiveCostBasis',
            field: 'effectiveCostBasis',
            headerName: 'Eff. Cost Basis',
            headerTooltip: 'What the position cost, less its option premium and its dividends.',
            width: 140,
            valueFormatter: params => this.formatCurrency(params.value),
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'currentPrice',
            headerName: 'Current Price',
            width: 130,
            sortable: false,
            filter: false,
            cellRenderer: (params: ICellRendererParams<AssignedGridRow>) => {
                const cell = createQuoteDependentCell('current-price-cell quote-cell quote-dependent');
                const entry = params.data as AssignmentEntry | undefined;
                if (!entry?.trade || this.isClosedStatus(entry.trade.status)) {
                    return cell;
                }
                const quoteEntry = ensureAssignedQuoteEntry.call(this, entry, quoteEntries);
                if (quoteEntry) {
                    quoteEntry.currentPriceCell = cell;
                }
                return cell;
            }
        },
        {
            colId: 'marketValue',
            headerName: 'Market Value',
            width: 135,
            sortable: false,
            filter: false,
            cellRenderer: (params: ICellRendererParams<AssignedGridRow>) => {
                const cell = createQuoteDependentCell('market-value-cell quote-dependent');
                const entry = params.data as AssignmentEntry | undefined;
                if (entry?.trade && !this.isClosedStatus(entry.trade.status)) {
                    const quoteEntry = ensureAssignedQuoteEntry.call(this, entry, quoteEntries);
                    if (quoteEntry) {
                        quoteEntry.marketValueCell = cell;
                    }
                }
                return cell;
            }
        },
        {
            colId: 'unrealizedGL',
            headerName: 'Gain/Loss',
            width: 210,
            sortable: false,
            filter: false,
            cellRenderer: (params: ICellRendererParams<AssignedGridRow>) => {
                const entry = params.data as AssignmentEntry | undefined;
                if (!entry?.trade) {
                    return createQuoteDependentCell('unrealized-gl-cell quote-dependent');
                }

                const isClosed = this.isClosedStatus(entry.trade.status);
                if (isClosed) {
                    const cell = document.createElement('div');
                    cell.className = 'unrealized-gl-cell';

                    const realizedGL = Number(entry.trade.pl) || 0;
                    const basis = Math.abs(entry.effectiveCostBasis);
                    const realizedPct = basis > 0 ? (realizedGL / basis) * 100 : 0;

                    const absEl = document.createElement('span');
                    absEl.className = 'gl-absolute';
                    absEl.textContent = this.formatCurrency(realizedGL, { signed: true });
                    cell.appendChild(absEl);

                    const pctEl = document.createElement('span');
                    pctEl.className = 'gl-percent';
                    const mag = Math.abs(realizedPct);
                    const pctStr = this.formatNumber(mag, { decimals: 2, useGrouping: true }) ?? mag.toFixed(2);
                    pctEl.textContent = `${realizedGL > 0 ? '+' : realizedGL < 0 ? '\u2212' : ''}${pctStr}%`;
                    cell.appendChild(pctEl);

                    cell.classList.add(realizedGL > 0 ? 'pl-positive' : realizedGL < 0 ? 'pl-negative' : 'pl-neutral');
                    return cell;
                }

                const cell = createQuoteDependentCell('unrealized-gl-cell quote-dependent');
                const quoteEntry = ensureAssignedQuoteEntry.call(this, entry, quoteEntries);
                if (quoteEntry) {
                    quoteEntry.unrealizedGLCell = cell;
                }
                return cell;
            }
        },
        {
            colId: 'notes',
            headerName: 'Notes',
            minWidth: 180,
            flex: 1,
            valueGetter: params => (params.data as AssignmentEntry)?.trade?.notes || '',
            valueFormatter: params => ((params.value || '') as string) || '—',
            cellClass: 'notes-col',
            tooltipValueGetter: params => ((params.value || '') as string)
        }
    ];
}

function createAssignedGridOptions(
    this: AssignedPositionsContext,
    rows: AssignmentEntry[],
    quoteEntries: Map<string, Record<string, unknown>>
): GridOptions<AssignedGridRow> {
    const context = this;
    return {
        rowData: buildAssignedRowsWithDetail(rows, this.expandedAssignedTradeId),
        columnDefs: buildAssignedColumnDefs.call(this, quoteEntries),
        defaultColDef: {
            sortable: true,
            resizable: true,
            filter: true,
            minWidth: 95
        },
        getRowId: params => {
            const row = params.data as AssignedGridRow;
            if (row._isDetailRow && row._parentTrade) {
                return `detail-${assignmentRowKey({ trade: row._parentTrade } as AssignmentEntry)}`;
            }
            return assignmentRowKey(params.data as AssignmentEntry);
        },
        isFullWidthRow: params => !!(params.rowNode.data as AssignedGridRow)?._isDetailRow,
        fullWidthCellRenderer: createPositionDetailPanelRenderer(context, { threeCol: true, tradeBreakdown: true }),
        getRowHeight: params => {
            const row = params.node.data as AssignedGridRow;
            return row?._isDetailRow ? 800 : 48;
        },
        onRowClicked: params => {
            const row = params.data as AssignedGridRow;
            if (row?._isDetailRow) return;
            const entry = row as AssignmentEntry;
            const tradeId = String(entry?.trade?.id ?? '');
            if (!tradeId) return;
            context.expandedAssignedTradeId = context.expandedAssignedTradeId === tradeId ? null : tradeId;
            params.api.setGridOption(
                'rowData',
                buildAssignedRowsWithDetail(context.filteredAssignmentEntries as unknown as AssignmentEntry[], context.expandedAssignedTradeId)
            );
        },
        domLayout: 'autoHeight',
        headerHeight: 44,
        rowBuffer: 10,
        animateRows: false,
        overlayNoRowsTemplate: '<span class="ag-overlay-no-rows-center">No assigned positions match the current filter.</span>'
    };
}

export function updateAssignedPositionsTable(this: AssignedPositionsContext): void {
    const stats = this.latestStats;
    const assignmentStats = (stats?.assignmentStats as Record<string, unknown> | undefined);
    const assignments = (assignmentStats?.assignments as AssignmentEntry[] | undefined) || [];

    const currentFilter = this.assignedPositionsStatusFilter;
    const filteredAssignments = assignments.filter(({ trade }) => {
        if (currentFilter === 'open') {
            return !this.isClosedStatus(trade.status);
        } else if (currentFilter === 'closed') {
            return this.isClosedStatus(trade.status);
        }
        return true;
    });

    document.querySelectorAll('.premium-breakdown-popup').forEach(el => el.remove());

    const gridRoot = document.getElementById('assigned-positions-table') as HTMLElement | null;
    if (!gridRoot) {
        return;
    }

    this.expandedAssignedTradeId = null;
    this.filteredAssignmentEntries = filteredAssignments as unknown as Record<string, unknown>[];

    const quoteEntries = new Map<string, Record<string, unknown>>();
    if (!this.assignedPositionsGridApi || this.assignedPositionsGridApi.isDestroyed()) {
        this.assignedPositionsGridApi = createGrid(
            gridRoot,
            createAssignedGridOptions.call(this, filteredAssignments, quoteEntries)
        );
    } else {
        this.assignedPositionsGridApi.updateGridOptions({
            columnDefs: buildAssignedColumnDefs.call(this, quoteEntries),
            rowData: buildAssignedRowsWithDetail(filteredAssignments, null)
        });
        // AG Grid reuses existing cell DOM elements when colIds are unchanged,
        // so cellRenderers are not re-called and quoteEntries stays empty.
        // Force a full cell re-render so new closures register their cells.
        this.assignedPositionsGridApi.refreshCells({ force: true });
    }

    startAssignedQuotes.call(this, quoteEntries);
}

export function updateAssignedPositionMetrics(
    this: AssignedPositionsContext,
    entry: Record<string, unknown>,
    quote: Record<string, unknown>
): void {
    if (!entry || !quote) {
        return;
    }

    const currentPrice = Number(quote?.price);
    const shares = Number(entry.shares);
    const effectiveCostBasis = Number(entry.effectiveCostBasis);

    if (!Number.isFinite(currentPrice) || !Number.isFinite(shares) || !Number.isFinite(effectiveCostBasis)) {
        return;
    }

    const optionQuote = this.schwab?.tradeQuoteCache?.get(this.getSchwabTradeQuoteKey(entry.trade as TradeRecord))?.marketValue;
    const marketValue = heldPositionValue(
        { positionType: entry.positionType, shares }, currentPrice, typeof optionQuote === 'number' ? optionQuote : null);

    const currentPriceCell = entry.currentPriceCell as HTMLElement | undefined;
    if (currentPriceCell) {
        currentPriceCell.innerHTML = '';

        const priceSpan = document.createElement('span');
        priceSpan.className = 'quote-price';
        priceSpan.textContent = this.formatCurrency(currentPrice);
        currentPriceCell.appendChild(priceSpan);

        const rawPct = Number((quote as Record<string, unknown>).changePercent);
        const rawChg = Number((quote as Record<string, unknown>).change);
        const rawPrev = Number((quote as Record<string, unknown>).previousClose);
        const changePercent = Number.isFinite(rawPct) ? rawPct
            : (Number.isFinite(rawChg) && Number.isFinite(rawPrev) && rawPrev !== 0)
                ? (rawChg / rawPrev) * 100
                : null;

        if (changePercent !== null) {
            const changeSpan = document.createElement('span');
            changeSpan.className = 'quote-change';
            const mag = Math.abs(changePercent);
            const pctStr = this.formatNumber(mag, { decimals: 2, useGrouping: true }) ?? mag.toFixed(2);
            const prefix = changePercent > 0 ? '+' : changePercent < 0 ? '-' : '';
            changeSpan.textContent = `${prefix}${pctStr}%`;
            if (changePercent > 0) changeSpan.classList.add('is-up');
            else if (changePercent < 0) changeSpan.classList.add('is-down');
            else changeSpan.classList.add('is-flat');
            currentPriceCell.appendChild(changeSpan);
        }
    }

    const marketValueCell = entry.marketValueCell as HTMLElement | undefined;
    if (marketValueCell) {
        marketValueCell.textContent = marketValue === null ? 'No option quote' : this.formatCurrency(marketValue);
    }

    const unrealizedGLCell = entry.unrealizedGLCell as HTMLElement | undefined;
    if (unrealizedGLCell && marketValue === null) {
        unrealizedGLCell.textContent = '—';
        unrealizedGLCell.classList.remove('pl-positive', 'pl-negative', 'pl-neutral');
    } else if (unrealizedGLCell && marketValue !== null) {
        const unrealizedGL = marketValue - effectiveCostBasis;
        const unrealizedGLPercent = effectiveCostBasis !== 0 ? (unrealizedGL / effectiveCostBasis) * 100 : 0;
        unrealizedGLCell.innerHTML = '';

        const absValueEl = document.createElement('span');
        absValueEl.className = 'gl-absolute';
        absValueEl.textContent = this.formatCurrency(unrealizedGL, { signed: true });
        unrealizedGLCell.appendChild(absValueEl);

        const percentEl = document.createElement('span');
        percentEl.className = 'gl-percent';
        const percentMagnitude = Math.abs(unrealizedGLPercent);
        const percentNumber = this.formatNumber(percentMagnitude, { decimals: 2, useGrouping: true })
            ?? percentMagnitude.toFixed(2);
        const percentPrefix = unrealizedGL > 0 ? '+' : unrealizedGL < 0 ? '\u2212' : '';
        percentEl.textContent = `${percentPrefix}${percentNumber}%`;
        unrealizedGLCell.appendChild(percentEl);

        unrealizedGLCell.classList.remove('pl-positive', 'pl-negative', 'pl-neutral');
        if (unrealizedGL > 0) {
            unrealizedGLCell.classList.add('pl-positive');
        } else if (unrealizedGL < 0) {
            unrealizedGLCell.classList.add('pl-negative');
        } else {
            unrealizedGLCell.classList.add('pl-neutral');
        }
    }
}
