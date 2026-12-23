// The share card: its preview, chart and download.

import {
    SHARE_CARD_CHART_HEIGHT_RATIO,
    SHARE_CARD_CHART_MIN_HEIGHT,
    SHARE_CARD_CHART_WIDTH_RATIO,
    SHARE_CARD_EXPORT_SIZE
} from '@core/config'
import { renderEChart } from './charts/echarts.js'
import type { ToastVariant } from '@types-gl/common'
import type { EnrichedTrade } from '@types-gl/trade'
import type { CumulativePLSeries } from './profit-ranges'
import { createShareCardCanvas } from './share-card-image'

interface ShareCardContext {
  currentDate: Date
  cumulativePLRange: string
  shareCard: ShareCardElements
  trades: EnrichedTrade[]
  latestStats: DashboardStats | null
  normalizeCumulativePLRange(range: string): string
  getCumulativePLRangeLabel(range?: string): string
  getCumulativePLRangeWindow(range: string): { start: Date | null; end: Date | null }
  computeCumulativePLSeries(range: string): CumulativePLSeries | null
  isClosedStatus(status: unknown): boolean
  isFullyRealizedTrade(trade: TradeRecord): boolean
  parseDateValue(value: unknown): Date | null
  parseDecimal(value: unknown, fallback: number): number
  formatCurrency(value: unknown, opts?: Record<string, unknown>): string
  formatNumber(value: unknown, opts: Record<string, unknown>): string | null
  formatDayLabel(date: Date): string
  formatWeekLabel(date: Date): string
  getWeekEndingFriday(date: Date): Date | null
  getWeekKey(date: Date): string
  updateShareCard(stats: DashboardStats): void
  updateShareCardRangeLabel(range?: string): void
  calculateAdvancedStats(): DashboardStats
  downloadShareCard(): Promise<void>
  showNotification(message: string, variant?: ToastVariant): void
}

export type TradeRecord = Record<string, unknown>

export interface ShareCardElements {
  button: HTMLElement | null
  root: HTMLElement | null
  card: HTMLElement | null
  chartCanvas: HTMLElement | null
  chartTitle: HTMLElement | null
  rangeLabel: HTMLElement | null
  chart: unknown | null
  exportSize?: number
  metrics: {
    totalPL: HTMLElement | null
    winRate: HTMLElement | null
    profitFactor: HTMLElement | null
    totalROI: HTMLElement | null
  }
  timestamp: HTMLElement | null
}

export interface DashboardStats {
  realizedPL: number
  winRate: number
  profitFactor: number
  totalROI: number
  [key: string]: unknown
}

export function initializeShareCard(this: ShareCardContext): void {
    const button = document.getElementById('share-portfolio-card');
    const root = document.getElementById('share-card-root');
    const card = root?.querySelector('.share-card') as HTMLElement | null;
    const chartCanvas = document.getElementById('share-card-cumulative-chart');

    if (!button || !root || !card || !chartCanvas) {
        return;
    }

    if ((button as HTMLElement & { dataset: DOMStringMap }).dataset.initialized === 'true') {
        return;
    }

    this.shareCard.button = button;
    this.shareCard.root = root;
    this.shareCard.card = card;
    this.shareCard.chartCanvas = chartCanvas;
    this.shareCard.chartTitle = (card?.querySelector('.share-card__chart-title') as HTMLElement | null) || null;
    this.shareCard.rangeLabel = document.getElementById('share-card-range');
    this.shareCard.metrics = {
        totalPL: document.getElementById('share-card-total-pl'),
        winRate: document.getElementById('share-card-win-rate'),
        profitFactor: document.getElementById('share-card-profit-factor'),
        totalROI: document.getElementById('share-card-total-roi')
    };
    this.shareCard.timestamp = document.getElementById('share-card-date');

    this.updateShareCardRangeLabel();

    (button as HTMLElement & { dataset: DOMStringMap }).dataset.initialized = 'true';
    button.addEventListener('click', async (event) => {
        event.preventDefault();
        await this.downloadShareCard();
    });

    if (this.latestStats) {
        this.updateShareCard(this.latestStats);
    }
}

export function updateShareCardRangeLabel(this: ShareCardContext, range: string = this.cumulativePLRange): void {
    if (!this.shareCard) {
        return;
    }

    const label = this.getCumulativePLRangeLabel(range);
    if (this.shareCard.rangeLabel) {
        this.shareCard.rangeLabel.textContent = `Range: ${label}`;
    }
    if (this.shareCard.chartTitle) {
        this.shareCard.chartTitle.textContent = label
            ? `Cumulative P&L (${label})`
            : 'Cumulative P&L';
    }
    if (this.shareCard.chartCanvas) {
        const ariaLabel = label
            ? `Cumulative profit and loss chart for ${label.toLowerCase()}`
            : 'Cumulative profit and loss chart';
        this.shareCard.chartCanvas.setAttribute('aria-label', ariaLabel);
    }
}

export function updateShareCard(this: ShareCardContext, stats: DashboardStats): void {
    if (!this.shareCard?.card) {
        return;
    }

    const metrics = this.shareCard.metrics || { totalPL: null, winRate: null, profitFactor: null, totalROI: null };
    const safeStats = stats || this.latestStats || this.calculateAdvancedStats();

    const formatPercent = (value: unknown, decimals = 2) => {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) {
            return 'Infinite';
        }
        const formatted = this.formatNumber(numeric, { decimals, useGrouping: true });
        return formatted ? `${formatted}%` : `${numeric.toFixed(decimals)}%`;
    };

    if (metrics.totalPL) {
        metrics.totalPL.textContent = this.formatCurrency(safeStats.realizedPL || 0);
    }
    if (metrics.winRate) {
        metrics.winRate.textContent = formatPercent(safeStats.winRate, 1);
    }
    if (metrics.profitFactor) {
        const profitFactor = Number(safeStats.profitFactor);
        metrics.profitFactor.textContent = Number.isFinite(profitFactor)
            ? profitFactor.toFixed(2)
            : 'Infinite';
    }
    if (metrics.totalROI) {
        metrics.totalROI.textContent = formatPercent(safeStats.totalROI, 2);
    }
    if (this.shareCard.timestamp) {
        const now = new Date();
        this.shareCard.timestamp.textContent = now.toLocaleString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    this.updateShareCardRangeLabel();
}

export function refreshShareCardChart(this: ShareCardContext): void {
    const chartRoot = this.shareCard?.chartCanvas;
    if (!chartRoot) {
        return;
    }

    this.updateShareCardRangeLabel();

    const exportSize = Number(this.shareCard?.exportSize) || SHARE_CARD_EXPORT_SIZE;
    const cardWidth = (this.shareCard.card as HTMLElement | null)?.clientWidth || exportSize;
    const exportMode = (this.shareCard.card as HTMLElement & { dataset: DOMStringMap } | null)?.dataset.exportMode === 'true';
    const baseSize = exportMode ? exportSize : cardWidth;

    const canvasWidth = Math.round(Math.max(320, baseSize * SHARE_CARD_CHART_WIDTH_RATIO));
    const canvasHeight = Math.round(Math.max(SHARE_CARD_CHART_MIN_HEIGHT, baseSize * SHARE_CARD_CHART_HEIGHT_RATIO));

    chartRoot.style.setProperty('width', `${canvasWidth}px`, 'important');
    chartRoot.style.setProperty('height', `${canvasHeight}px`, 'important');

    if (exportMode) {
        chartRoot.style.setProperty('min-height', `${canvasHeight}px`);
    } else {
        chartRoot.style.removeProperty('min-height');
    }

    const series = this.computeCumulativePLSeries(this.cumulativePLRange);
    const hasData = Boolean(series?.labels?.length && series?.dataPoints?.length);
    const labels = hasData ? (series as CumulativePLSeries).labels : ['No Data'];
    const dataPoints = hasData ? (series as CumulativePLSeries).dataPoints : [0];
    const formatCurrencyValue = (value: unknown, decimals = 2) => this.formatCurrency(value, { decimals });

    this.shareCard.chart = renderEChart(chartRoot, this.shareCard.chart, {
        animation: false,
        aria: { enabled: true },
        grid: { top: 10, right: 16, bottom: 26, left: 8, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel' },
        tooltip: {
            trigger: 'axis',
            formatter: (params: unknown) => {
                const item = Array.isArray(params) ? params[0] as { value?: unknown } : null;
                return item ? `Cumulative P&L: ${formatCurrencyValue(item.value)}` : '';
            }
        },
        xAxis: {
            type: 'category',
            data: labels,
            axisTick: { show: false },
            axisLine: { show: false },
            axisLabel: {
                color: 'rgba(255, 255, 255, 0.58)',
                rotate: 0,
                fontSize: 12
            },
            splitLine: { show: false }
        },
        yAxis: {
            type: 'value',
            axisLine: { show: false },
            axisLabel: {
                color: 'rgba(255, 255, 255, 0.58)',
                formatter: (value: unknown) => formatCurrencyValue(value, 0),
                fontSize: 12
            },
            splitLine: { lineStyle: { color: 'rgba(255, 255, 255, 0.08)' } }
        },
        series: [{
            type: 'line',
            name: 'Cumulative P&L',
            data: dataPoints,
            showSymbol: hasData,
            symbolSize: hasData ? 6 : 0,
            smooth: 0.35,
            lineStyle: { color: '#4FC3F7', width: 2 },
            itemStyle: { color: '#4FC3F7' },
            areaStyle: {
                color: {
                    type: 'linear',
                    x: 0,
                    y: 0,
                    x2: 0,
                    y2: 1,
                    colorStops: [
                        { offset: 0, color: 'rgba(79, 195, 247, 0.38)' },
                        { offset: 1, color: 'rgba(79, 195, 247, 0.05)' }
                    ]
                }
            }
        }]
    });
}

export async function waitForShareCardChartRender(): Promise<void> {
    const raf = typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : null;

    if (!raf) {
        await new Promise(resolve => setTimeout(resolve, 200));
        return;
    }

    await new Promise<void>(resolve => {
        raf(() => {
            raf(() => resolve());
        });
    });
}

export async function downloadShareCard(this: ShareCardContext): Promise<void> {
    const button = this.shareCard?.button;

    if (!button) {
        this.showNotification('Sharing is unavailable right now.', 'error');
        return;
    }

    const exportSize = Number(this.shareCard?.exportSize) || SHARE_CARD_EXPORT_SIZE;

    const btn = button as HTMLButtonElement;
    const previousDisabled = btn.disabled;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.blur();

    const stats = this.latestStats || this.calculateAdvancedStats();
    this.updateShareCard(stats);
    let canvas: HTMLCanvasElement | null = null;
    try {
        canvas = createShareCardCanvas.call(this, stats, exportSize);
    } catch (error) {
        console.error('Failed to capture share card:', error);
        this.showNotification('Unable to prepare the share card image. Please try again.', 'error');
    }

    btn.removeAttribute('aria-busy');
    btn.disabled = previousDisabled;

    if (!canvas) {
        return;
    }

    try {
        const dataUrl = canvas.toDataURL('image/png');
        const today = new Date();
        const stamp = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('');
        const link = document.createElement('a');
        link.href = dataUrl;
        link.download = `gammaledger-portfolio-${stamp}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        this.showNotification('Portfolio snapshot saved as an image.', 'success');
    } catch (error) {
        console.error('Failed to download image:', error);
        this.showNotification('Image download failed. Please try again.', 'error');
    }
}
