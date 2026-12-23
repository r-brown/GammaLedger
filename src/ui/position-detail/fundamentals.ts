// The fundamentals column: valuation, balance sheet and dividend.

import type { StockMetrics } from '../../types/integrations.js'
import { el, fmtCap, fmtPct, makeKV, txt } from './dom'
import { buildSparklineSVG } from './charts'

export function renderFundamentalsColumn(
  container: HTMLElement,
  metrics: StockMetrics,
  livePrice: number | null,
  activeStrike: number | null = null
): void {
  container.textContent = ''

  const header = el('div', 'pdp-section-header')
  header.appendChild(txt('Fundamentals'))
  container.appendChild(header)

  // ── § Price & Volatility ───────────────────────────────────
  const pvHead = el('div', 'pdp-sub-header')
  pvHead.appendChild(txt('Price & Volatility'))
  container.appendChild(pvHead)

  const price = livePrice ?? metrics.currentPrice
  if (metrics.week52High !== null && metrics.week52Low !== null) {
    const rng = metrics.week52High - metrics.week52Low
    if (price !== null) {
      const priceLabel = el('div', 'pdp-range-price-label')
      priceLabel.appendChild(txt(`$${price.toFixed(2)}`))
      container.appendChild(priceLabel)
    }
    const rangeRow = el('div', 'pdp-range-row')
    const lowLabel = el('span', 'pdp-range-label')
    lowLabel.appendChild(txt(`$${metrics.week52Low.toFixed(0)}`))
    const track = el('div', 'pdp-range-track')
    if (price !== null && rng > 0) {
      const pct = Math.min(100, Math.max(0, ((price - metrics.week52Low) / rng) * 100))
      const dot = el('div', 'pdp-range-dot')
      dot.style.left = `${pct}%`
      track.appendChild(dot)
    }
    if (activeStrike !== null && rng > 0) {
      const strikePct = ((activeStrike - metrics.week52Low) / rng) * 100
      if (strikePct >= -5 && strikePct <= 105) {
        const clampedPct = Math.min(100, Math.max(0, strikePct))
        const strikeMarker = el('div', 'pdp-range-strike')
        strikeMarker.style.left = `${clampedPct}%`
        strikeMarker.title = `Strike: $${activeStrike.toFixed(2)}`
        track.appendChild(strikeMarker)
      }
    }
    const highLabel = el('span', 'pdp-range-label')
    highLabel.appendChild(txt(`$${metrics.week52High.toFixed(0)}`))
    rangeRow.appendChild(lowLabel)
    rangeRow.appendChild(track)
    rangeRow.appendChild(highLabel)
    container.appendChild(rangeRow)
  }

  const pvGrid = el('div', 'pdp-kv-grid')
  pvGrid.appendChild(makeKV('Beta', metrics.beta !== null ? metrics.beta.toFixed(2) : '—'))
  pvGrid.appendChild(makeKV('HV30', metrics.vol3MonthStd !== null ? `${metrics.vol3MonthStd.toFixed(0)}%` : '—'))
  if (metrics.vol10DayAvg !== null && metrics.vol3MonthAvg !== null && metrics.vol3MonthAvg > 0) {
    const ratio = metrics.vol10DayAvg / metrics.vol3MonthAvg
    const cls = ratio > 1.3 ? ' pdp-kv-value--warn' : ratio < 0.7 ? ' pdp-kv-value--muted' : ''
    const wrap = el('div', 'pdp-kv')
    const l = el('div', 'pdp-kv-label'); l.appendChild(txt('Vol 10D/3M'))
    const v = el('div', `pdp-kv-value${cls}`); v.appendChild(txt(`${ratio.toFixed(2)}× avg`))
    wrap.appendChild(l); wrap.appendChild(v); pvGrid.appendChild(wrap)
  }
  if (metrics.priceRelToSP500_13W !== null) {
    const v = metrics.priceRelToSP500_13W
    pvGrid.appendChild(makeKV('vs SPX 13W', fmtPct(v, true), v > 0, v < 0))
  }
  container.appendChild(pvGrid)

  // ── § Valuation ────────────────────────────────────────────
  const valHead = el('div', 'pdp-sub-header')
  valHead.appendChild(txt('Valuation'))
  container.appendChild(valHead)

  const valGrid = el('div', 'pdp-kv-grid')
  valGrid.appendChild(makeKV('P/E TTM', metrics.peTTM !== null ? `${metrics.peTTM.toFixed(0)}×` : '—'))
  valGrid.appendChild(makeKV('Fwd P/E', metrics.forwardPE !== null ? `${metrics.forwardPE.toFixed(0)}×` : '—'))
  valGrid.appendChild(makeKV('P/FCF', metrics.pfcfTTM !== null ? `${metrics.pfcfTTM.toFixed(0)}×` : '—'))
  valGrid.appendChild(makeKV('EV/EBITDA', metrics.evEbitda !== null ? `${metrics.evEbitda.toFixed(0)}×` : '—'))
  valGrid.appendChild(makeKV('Mkt Cap', fmtCap(metrics.marketCap)))
  valGrid.appendChild(makeKV('ROE', fmtPct(metrics.roeTTM), (metrics.roeTTM ?? 0) > 0, false))
  container.appendChild(valGrid)

  // ── § Quality ──────────────────────────────────────────────
  const qualHead = el('div', 'pdp-sub-header')
  qualHead.appendChild(txt('Quality'))
  container.appendChild(qualHead)

  const qualGrid = el('div', 'pdp-kv-grid')
  qualGrid.appendChild(makeKV('Net Margin', fmtPct(metrics.netMarginTTM), (metrics.netMarginTTM ?? 0) > 0, (metrics.netMarginTTM ?? 0) < 0))
  qualGrid.appendChild(makeKV('Op Margin', fmtPct(metrics.operatingMarginTTM), (metrics.operatingMarginTTM ?? 0) > 0, (metrics.operatingMarginTTM ?? 0) < 0))
  qualGrid.appendChild(makeKV('Rev Growth', fmtPct(metrics.revenueGrowthYoY, true), (metrics.revenueGrowthYoY ?? 0) > 0, (metrics.revenueGrowthYoY ?? 0) < 0))
  qualGrid.appendChild(makeKV('EPS Growth', fmtPct(metrics.epsGrowthYoY, true), (metrics.epsGrowthYoY ?? 0) > 0, (metrics.epsGrowthYoY ?? 0) < 0))
  qualGrid.appendChild(makeKV('Curr Ratio', metrics.currentRatio !== null ? metrics.currentRatio.toFixed(1) : '—'))
  qualGrid.appendChild(makeKV('D/E', metrics.debtToEquity !== null ? metrics.debtToEquity.toFixed(1) : '—'))
  container.appendChild(qualGrid)

  // ── § Trend Sparklines ─────────────────────────────────────
  const hasSparklines = metrics.epsAnnual.length >= 2 || metrics.grossMarginSeries.length >= 2 || metrics.fcfPerShareSeries.length >= 2
  if (hasSparklines) {
    const spHead = el('div', 'pdp-sub-header')
    spHead.appendChild(txt('Trends (annual)'))
    container.appendChild(spHead)

    if (metrics.epsAnnual.length >= 2) {
      const spRow = el('div', 'pdp-sparkline-row')
      const spLabel = el('div', 'pdp-sparkline-label'); spLabel.appendChild(txt('EPS'))
      spRow.appendChild(spLabel)
      spRow.appendChild(buildSparklineSVG(metrics.epsAnnual.map(p => p.v)))
      container.appendChild(spRow)
    }
    if (metrics.grossMarginSeries.length >= 2) {
      const spRow = el('div', 'pdp-sparkline-row')
      const spLabel = el('div', 'pdp-sparkline-label'); spLabel.appendChild(txt('Gross Margin'))
      spRow.appendChild(spLabel)
      spRow.appendChild(buildSparklineSVG(metrics.grossMarginSeries.map(p => p.v)))
      container.appendChild(spRow)
    }
    if (metrics.fcfPerShareSeries.length >= 2) {
      const spRow = el('div', 'pdp-sparkline-row')
      const spLabel = el('div', 'pdp-sparkline-label'); spLabel.appendChild(txt('FCF/Share'))
      spRow.appendChild(spLabel)
      spRow.appendChild(buildSparklineSVG(metrics.fcfPerShareSeries.map(p => p.v)))
      container.appendChild(spRow)
    }
  }
}
