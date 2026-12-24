// @vitest-environment jsdom
// What the dashboard charts are given to draw.
import { beforeEach, expect, it, vi } from 'vitest'
import { updateWinRateByStrategyChart } from '../../src/ui/charts/win-rate'
import { renderTickerPLChart } from '../../src/ui/charts/ticker-pl'
import { renderEChart } from '../../src/ui/charts/echarts.js'

vi.mock('../../src/ui/charts/echarts.js', () => ({ renderEChart: vi.fn(() => ({ on: vi.fn(), off: vi.fn() })), disposeChartInstance: vi.fn() }))
const drawn = () => vi.mocked(renderEChart).mock.lastCall![2] as Record<string, any>

beforeEach(() => {
    document.body.innerHTML = '<div id="winRateChart"></div><details id="winRateTable"></details><div id="tickerPLChart"></div>'
    document.documentElement.style.setProperty('--color-text-secondary', '#abcdef')
})

const chartOf = (results: Array<[string, number]>) => updateWinRateByStrategyChart.call({
    charts: {}, getClosedTradesInRange: () => results.map(([strategy, pl]) => ({ strategy, pl })),
    calculateRealizedPL: (trade: { pl: number }) => trade.pl, formatPercent: (value: number) => `${value.toFixed(1)}%`,
    openTradesFilteredByStrategy: vi.fn()
} as never)

it('win rates are bars from 0 to 100 %, the best on top, with the number of trades', () => {
    chartOf([['Wheel', 10], ['Wheel', -5], ['Wheel', 0], ['Wheel', 3], ['Long Put', 8]])
    const { xAxis, yAxis, series } = drawn()
    expect([xAxis.min, xAxis.max]).toEqual([0, 100])
    // The lowest entry is drawn first, so the best one ends up on top.
    expect(yAxis.data).toEqual(['Wheel (4)', 'Long Put (1)'])
    expect(series[0].type).toBe('bar')
    expect(series[0].data).toEqual([50, 100])
    expect(series[0].label.formatter({ value: 50 })).toBe('50.0%')
})

it('says so when nothing is closed yet', () => {
    chartOf([])
    expect(drawn().series[0].data).toEqual([])
    expect(drawn().title.text).toBe('No closed trades yet')
})

it('the text of the ticker chart follows the theme', () => {
    renderTickerPLChart.call({ charts: {}, formatCurrency: String, openTradesFilteredByTicker: vi.fn() } as never,
        { tickerPL: [{ ticker: 'XYZ', realizedPL: 5, unrealizedPL: -2 }] } as never)
    const { xAxis, yAxis, series, legend } = drawn()
    expect([xAxis.axisLabel.color, yAxis.axisLabel.color, legend.textStyle.color, ...series.map((s: any) => s.label.color)])
        .toEqual(Array(5).fill('#abcdef'))
})
