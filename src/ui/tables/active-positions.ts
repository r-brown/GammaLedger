// src/ui/tables/active-positions.ts — Wave 9: Active positions grid rendering.
// Uses the .call(this, …) delegation pattern.

import {
  createGrid,
  type ColDef,
  type GridApi,
  type GridOptions,
  type ICellRendererParams
} from './ag-grid.js'
import { buildRowsWithDetail, createPositionDetailPanelRenderer } from '../position-detail/panel.js'
import { createAskCoachButton } from '../position-detail/ai-read.js'
import { type PositionDetailPanelContext } from '../position-detail/context.js'
import { computeAttentionByTrade, type AttentionItem } from '../attention.js'
import { renderAttentionList } from '../dashboard/attention-list.js'
import { createPositionPLCell } from './position-pl-cell.js'
import { positionResult, type PositionResult } from '@calculations/position-result'
import type { EarningsCalendarEntry } from '../../types/integrations.js'
import type { NormalizedLeg } from '@types-gl/leg'
import type { EnrichedTrade } from '@types-gl/trade'

type TradeRecord = Record<string, unknown>

interface ActivePositionsContext extends PositionDetailPanelContext {
  trades: TradeRecord[]
  activePositionsTrades: TradeRecord[]
  expandedTradeId: string | null
  currentView: string
  attentionByTrade: Map<string, AttentionItem>
  positionResultsTimer?: ReturnType<typeof setTimeout>
  positionResultOf(trade: TradeRecord): PositionResult | null
  activePositionsGridApi?: GridApi<TradeRecord> | null
  activeQuoteEntries: Map<string, Record<string, unknown>>
  isActiveStatus(status: unknown): boolean
  isWheelOrPmccTrade(trade: TradeRecord): boolean
  isAssignmentTrade(trade: TradeRecord): boolean
  hasNonExpiredOpenShortOptions(trade: TradeRecord): boolean
  lifecycleStatus?: string
  parseInteger(value: unknown, fallback: unknown, opts?: { allowNegative?: boolean }): number | null
  parseDecimal(value: unknown, fallback: unknown, opts?: { allowNegative?: boolean }): number | null
  createTickerElement(ticker: unknown, className?: string, opts?: Record<string, unknown>): HTMLElement
  openTradesFilteredByTicker(ticker: unknown): void
  summarizeLegs(legs: unknown[]): { legs: NormalizedLeg[] }
  getLegOrderDescriptor(leg: Record<string, unknown>): { action: string; side: string }
  buildLegLifecycleKey(leg: Record<string, unknown>): string
  inferOptionFlavor(trade: TradeRecord): 'call' | 'put' | null
  currentDate: Date
  getActiveStrikeForDisplay(summary: Record<string, unknown>): number | null
  formatNumber(value: unknown, opts?: Record<string, unknown>): string | null
  formatCurrency(value: unknown, opts?: Record<string, unknown>): string
  getQuoteEntryKey(trade: TradeRecord): string
  populateQuoteCell(cell: HTMLElement | null, trade: TradeRecord, row: HTMLElement | null, opts: Record<string, unknown>): void
  updateExpirationHighlight(cell: HTMLElement, trade: TradeRecord): void
  rebuildQuoteRefreshSchedule(): void
  startQuoteAutoRefreshIfNeeded(): void
  refreshActivePositionsQuotes(opts: { force?: boolean; immediate?: boolean; prime?: boolean }): void
  renderSchwabTradeQuoteCell(cell: HTMLElement, trade: TradeRecord): HTMLElement
  earningsMap: Map<string, EarningsCalendarEntry>
  getEarningsDateForTrade(trade: TradeRecord): EarningsCalendarEntry | null
  formatDate(d: string): string
}

const SEVERITY_DOT_CLASS: Record<number, string> = {
    3: 'position-status-dot--critical',
    2: 'position-status-dot--warning',
    1: 'position-status-dot--notice'
}

const SEVERITY_LABEL: Record<number, string> = {
    3: 'Act now',
    2: 'Look today',
    1: 'Worth a glance'
}

function buildAttentionPopup(item: AttentionItem, trade: TradeRecord): HTMLElement {
    const popup = document.createElement('div');
    popup.className = 'attention-popup';
    popup.setAttribute('role', 'tooltip');

    const header = document.createElement('div');
    header.className = 'attention-popup__header';
    const title = document.createElement('span');
    title.className = `attention-popup__title attention-popup__title--${item.severity}`;
    title.textContent = SEVERITY_LABEL[item.severity];
    header.appendChild(title);
    const position = document.createElement('span');
    position.className = 'attention-popup__position';
    const dte = item.dte !== null ? ` · ${item.dte} DTE` : '';
    position.textContent = `${item.ticker}${trade.strategy ? ` ${String(trade.strategy)}` : ''}${dte}`;
    header.appendChild(position);
    popup.appendChild(header);

    const list = document.createElement('ul');
    list.className = 'attention-popup__list';
    for (const finding of item.findings) {
        const li = document.createElement('li');
        li.className = 'attention-popup__finding';
        const dot = document.createElement('span');
        dot.className = `position-status-dot position-status-dot--mini ${SEVERITY_DOT_CLASS[finding.severity]}`;
        dot.setAttribute('aria-hidden', 'true');
        const body = document.createElement('div');
        const reason = document.createElement('div');
        reason.className = 'attention-popup__reason';
        reason.textContent = finding.reason;
        const action = document.createElement('div');
        action.className = 'attention-popup__action';
        action.textContent = finding.action;
        body.append(reason, action);
        li.append(dot, body);
        list.appendChild(li);
    }
    popup.appendChild(list);
    return popup;
}

/** Hover/focus popup appended to <body> (grid cells clip overflow); created on show, removed on hide. */
function attachHoverPopup(anchor: HTMLElement, build: () => HTMLElement): void {
    let popup: HTMLElement | null = null;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelHide = () => { if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; } };
    const remove = () => { popup?.remove(); popup = null; };
    const place = (el: HTMLElement) => {
        const r = anchor.getBoundingClientRect();
        let top = r.bottom + 8;
        if (top + el.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - el.offsetHeight - 8);
        const left = Math.max(8, Math.min(r.left - 8, window.innerWidth - el.offsetWidth - 8));
        el.style.top = `${top}px`;
        el.style.left = `${left}px`;
    };
    // Follows the dot while the page scrolls; a grid re-render can drop the dot without a
    // mouseleave, so the popup goes with it.
    const track = () => {
        if (!popup) return;
        if (!anchor.isConnected) { remove(); return; }
        place(popup);
        requestAnimationFrame(track);
    };
    const show = () => {
        cancelHide();
        if (popup || !anchor.isConnected) return;
        document.querySelectorAll('.attention-popup').forEach(el => el.remove());
        popup = build();
        document.body.appendChild(popup);
        place(popup);
        popup.classList.add('is-visible');
        popup.addEventListener('mouseenter', cancelHide);
        popup.addEventListener('mouseleave', hide);
        requestAnimationFrame(track);
    };
    function hide(): void {
        cancelHide();
        hideTimer = setTimeout(remove, 120);
    }
    anchor.addEventListener('mouseenter', show);
    anchor.addEventListener('mouseleave', hide);
    anchor.addEventListener('focus', show);
    anchor.addEventListener('blur', hide);
    anchor.addEventListener('keydown', (event) => { if (event.key === 'Escape') remove(); });
}

function createAttentionCell(
    attentionMap: Map<string, AttentionItem>,
    params: ICellRendererParams<TradeRecord>
): HTMLElement {
    const cell = document.createElement('div');
    cell.className = 'position-status-cell';
    const trade = params.data;
    const tradeId = trade ? String(trade.id ?? '') : '';
    const item = tradeId ? attentionMap.get(tradeId) : undefined;
    if (item && trade) {
        const dot = document.createElement('span');
        dot.className = `position-status-dot ${SEVERITY_DOT_CLASS[item.severity]}`;
        dot.tabIndex = 0;
        dot.setAttribute('role', 'img');
        dot.setAttribute('aria-label', `${SEVERITY_LABEL[item.severity]}: ${item.reasons.join('; ')}`);
        attachHoverPopup(dot, () => buildAttentionPopup(item, trade));
        cell.appendChild(dot);
    }
    return cell;
}

function activeRowKey(trade: TradeRecord): string {
    return String(trade.id ?? `${trade.ticker || 'active'}-${trade.openedDate || ''}`)
        .replace(/[^a-zA-Z0-9_-]/g, '-');
}

function resolveActiveStrike(this: ActivePositionsContext, trade: TradeRecord): number | null {
    let resolvedStrike = this.parseDecimal(trade.activeStrikePrice, null, { allowNegative: false });

    if (resolvedStrike === null && Array.isArray(trade.legs) && (trade.legs as unknown[]).length > 0) {
        const strikeSummary = this.summarizeLegs(trade.legs as unknown[]);
        const summaryStrike = this.getActiveStrikeForDisplay(strikeSummary);
        if (Number.isFinite(summaryStrike)) {
            resolvedStrike = summaryStrike;
        }
    }

    if (resolvedStrike === null) {
        resolvedStrike = this.parseDecimal(trade.strikePrice, null, { allowNegative: false });
    }

    return Number.isFinite(resolvedStrike) ? resolvedStrike : null;
}

function buildEarningsBadge(
    this: ActivePositionsContext,
    entry: EarningsCalendarEntry,
    ticker?: string
): HTMLElement {
    const badge = document.createElement('span');
    badge.className = 'earnings-badge';

    // Small calendar icon
    const iconSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    iconSvg.setAttribute('width', '9');
    iconSvg.setAttribute('height', '9');
    iconSvg.setAttribute('viewBox', '0 0 24 24');
    iconSvg.setAttribute('fill', 'none');
    iconSvg.setAttribute('stroke', 'currentColor');
    iconSvg.setAttribute('stroke-width', '2.5');
    iconSvg.setAttribute('stroke-linecap', 'round');
    iconSvg.setAttribute('stroke-linejoin', 'round');
    iconSvg.setAttribute('aria-hidden', 'true');
    const rectEl = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rectEl.setAttribute('x', '3'); rectEl.setAttribute('y', '4');
    rectEl.setAttribute('width', '18'); rectEl.setAttribute('height', '18');
    rectEl.setAttribute('rx', '2');
    const l1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l1.setAttribute('x1', '16'); l1.setAttribute('y1', '2'); l1.setAttribute('x2', '16'); l1.setAttribute('y2', '6');
    const l2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l2.setAttribute('x1', '8'); l2.setAttribute('y1', '2'); l2.setAttribute('x2', '8'); l2.setAttribute('y2', '6');
    const l3 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l3.setAttribute('x1', '3'); l3.setAttribute('y1', '10'); l3.setAttribute('x2', '21'); l3.setAttribute('y2', '10');
    iconSvg.appendChild(rectEl); iconSvg.appendChild(l1); iconSvg.appendChild(l2); iconSvg.appendChild(l3);

    const labelSpan = document.createElement('span');
    labelSpan.textContent = 'Earnings';

    badge.appendChild(iconSvg);
    badge.appendChild(labelSpan);

    // ── popup ──────────────────────────────────────────────────────────────
    const popup = document.createElement('div');
    popup.className = 'earnings-popup';
    popup.setAttribute('role', 'tooltip');

    // Header row: title + optional ticker
    const header = document.createElement('div');
    header.className = 'earnings-popup__header';
    const title = document.createElement('span');
    title.className = 'earnings-popup__title';
    title.textContent = 'Upcoming Earnings';
    header.appendChild(title);
    if (ticker) {
        const tickerPill = document.createElement('span');
        tickerPill.className = 'earnings-popup__ticker';
        tickerPill.textContent = ticker;
        header.appendChild(tickerPill);
    }
    popup.appendChild(header);

    // Date block — prominent
    const dateBlock = document.createElement('div');
    dateBlock.className = 'earnings-popup__date-block';
    const dateVal = document.createElement('span');
    dateVal.className = 'earnings-popup__date-value';
    dateVal.textContent = this.formatDate(entry.date);
    dateBlock.appendChild(dateVal);

    if (entry.hour) {
        const hourLabels: Record<string, string> = {
            bmo: '🌅 Before market open',
            amc: '🌆 After market close',
            dmh: '📈 During market hours',
        };
        const timeSpan = document.createElement('span');
        timeSpan.className = 'earnings-popup__date-sub';
        timeSpan.textContent = hourLabels[entry.hour] ?? entry.hour;
        dateBlock.appendChild(timeSpan);
    }
    popup.appendChild(dateBlock);

    // Details grid: period + EPS
    const hasDetails = (entry.quarter !== null && entry.year !== null) || entry.epsEstimate !== null;
    if (hasDetails) {
        const divider = document.createElement('div');
        divider.className = 'earnings-popup__divider';
        popup.appendChild(divider);

        const details = document.createElement('div');
        details.className = 'earnings-popup__details';

        if (entry.quarter !== null && entry.year !== null) {
            const periodRow = document.createElement('div');
            periodRow.className = 'earnings-popup__row';
            const periodLabel = document.createElement('span');
            periodLabel.className = 'earnings-popup__label';
            periodLabel.textContent = 'Period';
            const periodVal = document.createElement('span');
            periodVal.className = 'earnings-popup__value';
            periodVal.textContent = `Q${entry.quarter} ${entry.year}`;
            periodRow.appendChild(periodLabel);
            periodRow.appendChild(periodVal);
            details.appendChild(periodRow);
        }

        if (entry.epsEstimate !== null) {
            const epsRow = document.createElement('div');
            epsRow.className = 'earnings-popup__row';
            const epsLabel = document.createElement('span');
            epsLabel.className = 'earnings-popup__label';
            epsLabel.textContent = 'EPS Est.';
            const epsVal = document.createElement('span');
            epsVal.className = `earnings-popup__value ${entry.epsEstimate >= 0 ? 'earnings-popup__value--pos' : 'earnings-popup__value--neg'}`;
            epsVal.textContent = (entry.epsEstimate >= 0 ? '+' : '') + entry.epsEstimate.toFixed(2);
            epsRow.appendChild(epsLabel);
            epsRow.appendChild(epsVal);
            details.appendChild(epsRow);
        }

        popup.appendChild(details);
    }

    document.body.appendChild(popup);

    let hideTimer: ReturnType<typeof setTimeout> | null = null;

    const show = () => {
        if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }

        // Place off-screen with full CSS visibility so the browser resolves
        // `width: max-content` and gives us accurate offsetWidth/offsetHeight.
        popup.style.cssText = 'top:-9999px;left:-9999px;visibility:hidden;opacity:0;pointer-events:none;';
        popup.classList.add('is-visible');          // activate display-affecting styles
        void popup.offsetWidth;                     // force reflow

        const pw = popup.offsetWidth;
        const ph = popup.offsetHeight;

        // Reset inline styles, keep .is-visible for the transition
        popup.style.cssText = '';

        const r = badge.getBoundingClientRect();
        let top = r.top - ph - 8;
        let left = r.left;
        if (top < 8) top = r.bottom + 8;
        if (left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
        if (left < 8) left = 8;
        popup.style.top = `${top}px`;
        popup.style.left = `${left}px`;
    };

    const hide = () => {
        hideTimer = setTimeout(() => popup.classList.remove('is-visible'), 100);
    };

    badge.addEventListener('mouseenter', show);
    badge.addEventListener('mouseleave', hide);
    popup.addEventListener('mouseenter', () => { if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; } });
    popup.addEventListener('mouseleave', hide);

    return badge;
}

function createQuoteRenderer(
    this: ActivePositionsContext,
    quoteEntries: Map<string, Record<string, unknown>>,
    params: ICellRendererParams<TradeRecord>
): HTMLElement {
    const cell = document.createElement('div');
    cell.className = 'quote-cell';
    const trade = params.data;
    if (!trade) {
        cell.textContent = '—';
        return cell;
    }

    const rowProxy = document.createElement('div');
    const tickerValue = ((trade.ticker ?? '') as string).toString().trim().toUpperCase();
    const strike = resolveActiveStrike.call(this, trade);
    const dteValue = this.parseInteger(trade.dte, null, { allowNegative: false });

    rowProxy.dataset.ticker = tickerValue;
    if (Number.isFinite(strike)) {
        rowProxy.dataset.strikePrice = String(strike);
    }
    if (Number.isFinite(dteValue)) {
        rowProxy.dataset.dte = String(dteValue);
    }

    // Keyed by trade alone. It used to carry a `|row:${quoteEntries.size}` suffix,
    // which is neither stable nor meaningful: when AG Grid re-rendered a cell the
    // map size had moved on, so the same trade was registered twice and the first
    // entry lingered pointing at a detached cell.
    const quoteKey = this.getQuoteEntryKey(trade);
    rowProxy.dataset.quoteKey = quoteKey;
    this.populateQuoteCell(cell, trade, rowProxy, { deferNetworkFetch: true, scope: 'active-positions' });
    quoteEntries.set(quoteKey, { trade, row: rowProxy, cell, key: quoteKey });
    return cell;
}

function buildActivePositionsColumnDefs(
    this: ActivePositionsContext,
    quoteEntries: Map<string, Record<string, unknown>>,
    attentionMap: Map<string, AttentionItem>
): ColDef<TradeRecord>[] {
    const defs = buildActivePositionsBaseColumnDefs.call(this, quoteEntries, attentionMap);
    return isNarrowViewport() ? toCompactColumns(defs, params => createQuoteRenderer.call(this, quoteEntries, params)) : defs;
}

const NARROW_QUERY = '(max-width: 640px)';
// Phone view reads like a card list: ticker, days left and P&L. The rest is behind a tap.
const COMPACT_ORDER = ['attention', 'ticker', 'dte', 'pl'];

export function isNarrowViewport(): boolean {
    return typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches;
}

// Phone view reads like a card list: the ticker cell carries a second line
// (strategy · strike) so the position stays identifiable without the wide columns.
function toCompactColumns(
    defs: ColDef<TradeRecord>[],
    createPrice: (params: ICellRendererParams<TradeRecord>) => HTMLElement
): ColDef<TradeRecord>[] {
    const byId = new Map(defs.map(def => [def.colId, def]));
    return COMPACT_ORDER
        .map(id => byId.get(id))
        .filter((def): def is ColDef<TradeRecord> => Boolean(def))
        .map(def => {
            if (def.colId !== 'ticker') {
                return def.colId === 'attention' ? def : { ...def, width: def.colId === 'dte' ? 60 : 100, minWidth: 60, suppressHeaderFilterButton: true };
            }
            const renderer = def.cellRenderer as ((p: ICellRendererParams<TradeRecord>) => HTMLElement | string) | undefined;
            return {
                ...def,
                pinned: undefined,
                suppressHeaderFilterButton: true,
                width: 140,
                cellRenderer: (params: ICellRendererParams<TradeRecord>) => {
                    const wrap = document.createElement('div');
                    wrap.className = 'compact-position-cell';
                    const main = renderer ? renderer(params) : String(params.value ?? '');
                    if (typeof main === 'string') {
                        wrap.textContent = main;
                    } else {
                        wrap.appendChild(main);
                    }
                    const strategy = String(params.data?.strategy ?? '').trim();
                    const strike = Number(params.data?.strike);
                    const sub = document.createElement('span');
                    sub.className = 'compact-position-cell__sub';
                    sub.textContent = [strategy, Number.isFinite(strike) ? `$${strike}` : ''].filter(Boolean).join(' · ');
                    wrap.appendChild(sub);
                    // Prices are loaded for the price cells of the table. There is no room for the
                    // column here, but the P&L and what needs attention depend on the price.
                    const price = createPrice(params);
                    price.hidden = true;
                    wrap.appendChild(price);
                    return wrap;
                }
            };
        });
}

function buildActivePositionsBaseColumnDefs(
    this: ActivePositionsContext,
    quoteEntries: Map<string, Record<string, unknown>>,
    attentionMap: Map<string, AttentionItem>
): ColDef<TradeRecord>[] {
    return [
        {
            colId: 'attention',
            headerName: 'Needs attention',
            headerClass: 'header-for-screen-readers',
            headerTooltip: 'Needs attention: hover a dot for the findings and suggested next steps',
            width: 25,
            // The grid's defaultColDef sets minWidth: 90 for every column;
            // without this override that floor wins and `width` above is
            // silently ignored, so the column renders far wider than set.
            minWidth: 25,
            maxWidth: 25,
            pinned: 'left',
            sortable: false,
            filter: false,
            resizable: false,
            cellRenderer: (params: ICellRendererParams<TradeRecord>) => createAttentionCell(attentionMap, params)
        },
        {
            colId: 'ticker',
            field: 'ticker',
            headerName: 'Ticker',
            width: 120,
            pinned: 'left',
            cellRenderer: (params: ICellRendererParams<TradeRecord>) => {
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
            // Ask Coach straight from the row (01/01a); the column is hidden without an AI provider (G2).
            colId: 'askCoach',
            headerName: '',
            headerTooltip: 'Ask the AI Coach about this position',
            width: 64,
            minWidth: 64,
            maxWidth: 64,
            pinned: 'left',
            sortable: false,
            filter: false,
            resizable: false,
            hide: !this.isAIConfigured?.(),
            cellRenderer: (params: ICellRendererParams<TradeRecord>) => (params.data
                ? createAskCoachButton(this, { ticker: String(params.data.ticker ?? ''), trade: params.data }, 'row') ?? ''
                : '')
        },
        {
            colId: 'strategy',
            field: 'strategy',
            headerName: 'Strategy',
            minWidth: 100,
            flex: 0.7,
            valueFormatter: params => (params.value as string) || '—',
            filter: 'agTextColumnFilter'
        },
        {
            colId: 'strike',
            headerName: 'Strike',
            width: 110,
            valueGetter: params => params.data ? resolveActiveStrike.call(this, params.data) : null,
            valueFormatter: params => {
                const value = Number(params.value);
                return Number.isFinite(value)
                    ? (this.formatNumber(value, { style: 'currency', decimals: 2 }) ?? '—')
                    : '—';
            },
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'currentPrice',
            headerName: 'Current Price',
            width: 145,
            sortable: false,
            filter: false,
            cellRenderer: (params: ICellRendererParams<TradeRecord>) => createQuoteRenderer.call(this, quoteEntries, params)
        },
        {
            colId: 'optionSpreadMark',
            // Marks only exist with a Schwab connection; an empty column is noise.
            hide: !(this as unknown as { schwab?: { vault?: unknown; automaticRefresh?: boolean } }).schwab?.vault
                || !(this as unknown as { schwab?: { automaticRefresh?: boolean } }).schwab?.automaticRefresh,
            headerName: 'Option / Spread Mark',
            headerTooltip: 'Current Schwab mark per option or strategy unit. Multi-leg values are calculated from the open leg marks.',
            width: 175,
            sortable: false,
            filter: false,
            cellRenderer: (params: ICellRendererParams<TradeRecord>) => {
                const cell = document.createElement('div');
                cell.className = 'quote-cell';
                return params.data ? this.renderSchwabTradeQuoteCell(cell, params.data) : cell;
            }
        },
        {
            colId: 'pl',
            headerName: 'P&L',
            headerTooltip: 'Whole trade after fees. Without an option price: the result if the share price stays until expiration.',
            width: 130,
            valueGetter: params => params.data ? this.positionResultOf(params.data)?.amount ?? null : null,
            cellRenderer: (params: ICellRendererParams<TradeRecord>) => params.data
                ? createPositionPLCell(this.positionResultOf(params.data), amount => this.formatCurrency(amount, { signed: true }))
                : '',
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'dte',
            field: 'dte',
            headerName: 'DTE',
            width: 120,
            valueGetter: params => this.parseInteger(params.data?.dte, null, { allowNegative: false }),
            cellRenderer: (params: ICellRendererParams<TradeRecord>) => {
                const trade = params.data;
                const dteValue = this.parseInteger(trade?.dte, null, { allowNegative: false });

                const cell = document.createElement('div');
                cell.style.cssText = 'display:flex;align-items:center;gap:4px';

                const dteSpan = document.createElement('span');
                dteSpan.textContent = Number.isFinite(dteValue) ? String(dteValue) : '—';
                cell.appendChild(dteSpan);

                if (trade) {
                    if (params.eGridCell) {
                        this.updateExpirationHighlight(params.eGridCell, trade);
                    }
                    const entry = this.getEarningsDateForTrade(trade);
                    if (entry) {
                        const tickerStr = typeof trade.ticker === 'string' ? trade.ticker : undefined;
                        cell.appendChild(buildEarningsBadge.call(this, entry, tickerStr));
                    }
                }
                return cell;
            },
            cellClass: params => {
                const probe = document.createElement('span');
                if (params.data) {
                    this.updateExpirationHighlight(probe, params.data);
                }
                return Array.from(probe.classList).join(' ');
            },
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'maxRisk',
            field: 'maxRisk',
            headerName: 'Max Risk',
            width: 125,
            valueGetter: params => this.parseDecimal(params.data?.maxRisk, null, { allowNegative: false }),
            valueFormatter: params => Number.isFinite(params.value as number) ? this.formatCurrency(params.value) : '—',
            cellClass: 'pl-neutral',
            filter: 'agNumberColumnFilter'
        },
        {
            colId: 'notes',
            field: 'notes',
            headerName: 'Notes',
            minWidth: 180,
            flex: 1,
            valueFormatter: params => ((params.value || '') as string).trim() || '—',
            cellClass: 'notes-cell',
            tooltipValueGetter: params => ((params.value || '') as string).trim()
        }
    ];
}

function createActivePositionsGridOptions(
    this: ActivePositionsContext,
    rows: TradeRecord[],
    quoteEntries: Map<string, Record<string, unknown>>,
    attentionMap: Map<string, AttentionItem>
): GridOptions<TradeRecord> {
    const context = this;
    return {
        rowData: buildRowsWithDetail(rows, this.expandedTradeId),
        columnDefs: buildActivePositionsColumnDefs.call(this, quoteEntries, attentionMap),
        defaultColDef: {
            sortable: true,
            resizable: true,
            filter: true,
            minWidth: 90
        },
        rowClassRules: {
            'earnings-risk-row': (params: { data?: TradeRecord }) => {
                if ((params.data as TradeRecord & { _isDetailRow?: boolean })?._isDetailRow) return false;
                return !!this.getEarningsDateForTrade(params.data ?? {});
            }
        },
        getRowId: params => {
            const row = params.data as TradeRecord & { _isDetailRow?: boolean; _parentTrade?: TradeRecord };
            if (row._isDetailRow && row._parentTrade) {
                return `detail-${activeRowKey(row._parentTrade)}`;
            }
            return activeRowKey(params.data);
        },
        isFullWidthRow: params => !!(params.rowNode.data as TradeRecord & { _isDetailRow?: boolean })?._isDetailRow,
        fullWidthCellRenderer: createPositionDetailPanelRenderer(context, { threeCol: true, tradeBreakdown: true }),
        getRowHeight: params => {
            const row = params.node.data as TradeRecord & { _isDetailRow?: boolean };
            return row?._isDetailRow ? 800 : 46;
        },
        onRowClicked: params => {
            const row = params.data as TradeRecord & { _isDetailRow?: boolean };
            if (row?._isDetailRow) return;
            const tradeId = String(params.data?.id ?? '');
            if (!tradeId) return;
            context.expandedTradeId = context.expandedTradeId === tradeId ? null : tradeId;
            params.api.setGridOption('rowData', buildRowsWithDetail(context.activePositionsTrades, context.expandedTradeId));
        },
        domLayout: 'autoHeight',
        headerHeight: 44,
        rowBuffer: 10,
        animateRows: false,
        overlayNoRowsTemplate: '<span class="ag-overlay-no-rows-center">No active positions.</span>'
    };
}

/** The P&L of a position at the share price known right now. */
export function positionResultOf(this: ActivePositionsContext & ThisParameterType<typeof positionResult>, trade: TradeRecord): PositionResult | null {
    const ticker = String(trade.ticker ?? '').trim().toUpperCase();
    const price = Number(this.schwab?.quoteCache?.get(ticker)?.price ?? this.getCachedQuote(ticker)?.value?.price);
    return positionResult.call(this, trade as unknown as EnrichedTrade, price > 0 ? price : null);
}

function updateAttention(this: ActivePositionsContext): void {
    // The same map stays in use, because the cells of the table hold on to it.
    this.attentionByTrade.clear();
    computeAttentionByTrade.call(this, this.activePositionsTrades).forEach((item, id) => this.attentionByTrade.set(id, item));
    renderAttentionList(this.attentionByTrade.values(), id => openPosition.call(this, id));
}

/** Opens the details of a position in the table and scrolls to it. */
function openPosition(this: ActivePositionsContext, tradeId: string): void {
    document.querySelector<HTMLElement>('[data-tab-target="tables-active"]')?.click();
    this.expandedTradeId = tradeId;
    this.activePositionsGridApi?.setGridOption('rowData', buildRowsWithDetail(this.activePositionsTrades, tradeId));
    const index = this.activePositionsTrades.findIndex(trade => String(trade.id ?? '') === tradeId);
    const rowId = index < 0 ? '' : activeRowKey(this.activePositionsTrades[index]);
    requestAnimationFrame(() => {
        const row = document.querySelector(`#active-positions-table .ag-row[row-id="${CSS.escape(rowId)}"]`);
        const isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        row?.scrollIntoView({ block: 'start', behavior: isStill ? 'auto' : 'smooth' });
    });
}

/** New prices change the P&L and what needs attention. Many arriving together count once. */
export function refreshPositionResults(this: ActivePositionsContext): void {
    if (this.currentView !== 'dashboard' || this.positionResultsTimer) return;
    this.positionResultsTimer = setTimeout(() => {
        this.positionResultsTimer = undefined;
        if (this.currentView !== 'dashboard' || !this.activePositionsGridApi || this.activePositionsGridApi.isDestroyed()) return;
        updateAttention.call(this);
        this.activePositionsGridApi.refreshCells({ columns: ['attention', 'pl'], force: true });
    }, 200);
}

export function updateActivePositionsTable(
    this: ActivePositionsContext,
    openTrades: TradeRecord[] = (this.trades as TradeRecord[]).filter(trade => {
        if ((trade as TradeRecord & { lifecycleStatus?: string }).lifecycleStatus === 'awaiting_coverage') {
            return false;
        }
        if (this.isActiveStatus(trade.status)) {
            if (this.isWheelOrPmccTrade(trade) || this.isAssignmentTrade(trade)) {
                return this.hasNonExpiredOpenShortOptions(trade);
            }
            return true;
        }
        if (this.isAssignmentTrade(trade) && this.isWheelOrPmccTrade(trade)) {
            return this.hasNonExpiredOpenShortOptions(trade);
        }
        return false;
    })
): void {
    const gridRoot = document.getElementById('active-positions-table') as HTMLElement | null;
    if (!gridRoot) {
        return;
    }

    const sortedTrades = [...(Array.isArray(openTrades) ? openTrades : [])].sort((a, b) => {
        const dteA = this.parseInteger(a.dte, Number.POSITIVE_INFINITY, { allowNegative: false }) ?? Number.POSITIVE_INFINITY;
        const dteB = this.parseInteger(b.dte, Number.POSITIVE_INFINITY, { allowNegative: false }) ?? Number.POSITIVE_INFINITY;
        return dteA - dteB;
    });

    this.expandedTradeId = null;
    this.activePositionsTrades = sortedTrades;

    updateAttention.call(this);
    const attentionMap = this.attentionByTrade;
    const quoteEntries = new Map<string, Record<string, unknown>>();
    if (!this.activePositionsGridApi || this.activePositionsGridApi.isDestroyed()) {
        this.activePositionsGridApi = createGrid(
            gridRoot,
            createActivePositionsGridOptions.call(this, sortedTrades, quoteEntries, attentionMap)
        );
    } else {
        this.activePositionsGridApi.updateGridOptions({
            columnDefs: buildActivePositionsColumnDefs.call(this, quoteEntries, attentionMap),
            rowData: buildRowsWithDetail(sortedTrades, this.expandedTradeId)
        });
    }

    if (gridRoot.dataset.narrowBound !== 'true') {
        gridRoot.dataset.narrowBound = 'true';
        window.matchMedia(NARROW_QUERY).addEventListener('change', () => {
            this.activePositionsGridApi?.updateGridOptions({
                columnDefs: buildActivePositionsColumnDefs.call(
                    this,
                    this.activeQuoteEntries,
                    this.attentionByTrade
                )
            });
        });
    }

    this.activeQuoteEntries = quoteEntries;
    this.rebuildQuoteRefreshSchedule();
    this.startQuoteAutoRefreshIfNeeded();
    // Prime, not force: a rebuild re-renders rows whose cached quote is still
    // fresh, and forcing would spend an API call to re-fetch a price we already
    // have. Priming fills only the empty cells — and does nothing at all when
    // the dashboard is not the visible view.
    this.refreshActivePositionsQuotes({ prime: true });
}
