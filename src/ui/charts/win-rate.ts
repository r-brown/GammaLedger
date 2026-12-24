// The share of winning trades per strategy, as bars from 0 to 100 %.
// Uses the .call(this, …) delegation pattern.

import { escapeHTML } from '@utils/dom'
import { axisTextColor } from './chart-theme'
import { DRILL_HINT, renderChartDataTable } from './dashboard-charts'
import { renderEChart } from './echarts.js'

type TradeRecord = Record<string, unknown>

interface WinRateContext {
    charts: Record<string, unknown>
    getClosedTradesInRange(): TradeRecord[]
    calculateRealizedPL(trade: TradeRecord | null | undefined): number
    formatPercent(value: unknown, fallback: string, opts?: Record<string, unknown>): string
    openTradesFilteredByStrategy(strategy: unknown): void
}

/** More bars than this do not fit; the table under the chart lists every strategy. */
const MAX_BARS = 12

interface StrategyWinRate { strategy: string; total: number; winRate: number }

function winRates(context: WinRateContext): StrategyWinRate[] {
    const byStrategy = new Map<string, { total: number; wins: number }>()
    for (const trade of context.getClosedTradesInRange()) {
        const strategy = String(trade.strategy || 'Unknown')
        const entry = byStrategy.get(strategy) ?? { total: 0, wins: 0 }
        entry.total += 1
        if (context.calculateRealizedPL(trade) > 0) entry.wins += 1
        byStrategy.set(strategy, entry)
    }
    return [...byStrategy]
        .map(([strategy, { total, wins }]) => ({ strategy, total, winRate: wins / total * 100 }))
        .sort((a, b) => b.winRate - a.winRate || b.total - a.total)
}

export function updateWinRateByStrategyChart(this: WinRateContext): void {
    const root = document.getElementById('winRateChart')
    if (!root) return

    const rates = winRates(this)
    renderChartDataTable('winRateTable', ['Strategy', 'Trades', 'Win rate'],
        rates.map(item => [item.strategy, String(item.total), this.formatPercent(item.winRate, '0%', { decimals: 1 })]))

    // The most traded strategies, drawn from the bottom up: the best rate ends up on top.
    const mostTraded = new Set([...rates].sort((a, b) => b.total - a.total).slice(0, MAX_BARS))
    const bars = rates.filter(item => mostTraded.has(item)).reverse()
    const color = axisTextColor()

    const chart = renderEChart(root, this.charts.winRate, {
        aria: { enabled: true },
        title: { show: !bars.length, text: 'No closed trades yet', left: 'center', top: 'middle', textStyle: { color, fontSize: 14, fontWeight: 'normal' } },
        grid: { top: 8, right: 56, bottom: 22, left: 10, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel' },
        tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            formatter: (params: unknown) => {
                const bar = Array.isArray(params) ? bars[(params[0] as { dataIndex: number }).dataIndex] : undefined
                if (!bar) return ''
                const wins = Math.round(bar.winRate * bar.total / 100)
                // The strategy name comes from the user's file, and a tooltip is inserted as HTML.
                return `${escapeHTML(bar.strategy)}: ${wins} of ${bar.total} trade${bar.total === 1 ? '' : 's'} won${DRILL_HINT}`
            }
        },
        xAxis: {
            type: 'value', min: 0, max: 100, show: bars.length > 0,
            axisLabel: { color, formatter: '{value}%' },
            splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.16)' } }
        },
        yAxis: {
            type: 'category',
            data: bars.map(item => `${item.strategy} (${item.total})`),
            axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color }
        },
        series: [{
            type: 'bar',
            name: 'Win rate',
            barMaxWidth: 26,
            showBackground: true,
            backgroundStyle: { color: 'rgba(148, 163, 184, 0.14)' },
            itemStyle: { color: '#1FB8CD' },
            label: {
                show: true, position: 'right', color,
                formatter: (bar: { value?: unknown }) => this.formatPercent(bar.value, '0%', { decimals: 1 })
            },
            data: bars.map(item => item.winRate)
        }]
    })
    this.charts.winRate = chart

    const events = chart as { off?: (event: string) => void; on?: (event: string, handler: (bar: { dataIndex: number }) => void) => void }
    events.off?.('click')
    events.on?.('click', ({ dataIndex }) => { if (bars[dataIndex]) this.openTradesFilteredByStrategy(bars[dataIndex].strategy) })
    root.style.cursor = bars.length ? 'pointer' : ''
}
