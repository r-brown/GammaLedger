// The signals column: earnings, ratings and insider trades.

import type { SignalsData, EarningsSurprise } from '../../types/integrations.js'
import { safeExternalUrl } from '@utils/dom'
import { el, fmtRelTime, txt } from './dom'
import { buildEarningsDotPlot } from './charts'
import { renderInsiders } from './insiders'

/** Quarters that beat the estimate, out of those with a reported result. */
export function countEarningsBeats(earnings: EarningsSurprise[]): { beats: number; reported: number } {
  const surprises = earnings.map(q => q.surprisePercent).filter((v): v is number => v !== null)
  return { beats: surprises.filter(v => v > 0).length, reported: surprises.length }
}

export function renderSignalsColumn(
  container: HTMLElement,
  signals: SignalsData,
  earnings: EarningsSurprise[] | null = null,
  opts: { skipNews?: boolean; skipInsiders?: boolean } = {}
): void {
  container.textContent = ''

  const header = el('div', 'pdp-section-header')
  header.appendChild(txt('Signals'))
  container.appendChild(header)

  // ── Earnings block — built here, appended after analyst sentiment ─
  let earningsBlock: HTMLElement | null = null
  if (earnings && earnings.length > 0) {
    const { beats, reported } = countEarningsBeats(earnings)
    const validPcts = earnings.map(q => q.surprisePercent).filter((v): v is number => v !== null)
    const avgSurprise = validPcts.length > 0
      ? validPcts.reduce((a, b) => a + b, 0) / validPcts.length : null

    const block = el('div', 'pdp-earn-block')
    const headerRow = el('div', 'pdp-earn-header')
    const lbl = el('span', 'pdp-earn-title')
    lbl.appendChild(txt('📅 Earnings History'))
    headerRow.appendChild(lbl)
    const sumEl = el('span', 'pdp-earn-summary')
    const avgStr = avgSurprise !== null
      ? `avg ${avgSurprise >= 0 ? '+' : ''}${avgSurprise.toFixed(1)}%` : ''
    sumEl.appendChild(txt(`${reported ? `${beats} of ${reported} beats` : 'No results yet'}${avgStr ? ' · ' + avgStr : ''}`))
    headerRow.appendChild(sumEl)
    block.appendChild(headerRow)
    block.appendChild(buildEarningsDotPlot(earnings))
    const legend = el('div', 'pdp-earn-legend')
    const actDot = el('span', 'pdp-earn-legend-dot pdp-earn-legend-dot--actual')
    legend.appendChild(actDot)
    legend.appendChild(txt('Actual'))
    const estDot = el('span', 'pdp-earn-legend-dot pdp-earn-legend-dot--estimate')
    legend.appendChild(estDot)
    legend.appendChild(txt('Estimate'))
    block.appendChild(legend)
    earningsBlock = block
  }

  function addSignalRow(icon: string, label: string, detail: string): void {
    const row = el('div', 'pdp-signal-row')
    const iconEl = el('span', 'pdp-signal-icon')
    iconEl.appendChild(txt(icon))
    const body = el('span')
    const labelEl = el('span', 'pdp-signal-label')
    labelEl.appendChild(txt(label))
    const detailEl = el('span', 'pdp-signal-detail')
    detailEl.appendChild(txt(detail))
    body.appendChild(labelEl)
    body.appendChild(detailEl)
    row.appendChild(iconEl)
    row.appendChild(body)
    container.appendChild(row)
  }

  // ── Analyst Sentiment ────────────────────────────────────────
  if (signals.recommendation) {
    const r = signals.recommendation
    const total = r.strongBuy + r.buy + r.hold + r.sell + r.strongSell || 1
    const weightedScore = (2 * r.strongBuy + r.buy - r.sell - 2 * r.strongSell) / total
    const sentimentLabel =
      weightedScore > 1.0  ? 'Strong Buy' :
      weightedScore > 0.4  ? 'Buy' :
      weightedScore > -0.4 ? 'Neutral' :
      weightedScore > -1.0 ? 'Sell' : 'Strong Sell'
    const sentimentCls =
      weightedScore > 0.4  ? 'pdp-sentiment--bull' :
      weightedScore < -0.4 ? 'pdp-sentiment--bear' : 'pdp-sentiment--neut'
    const bullishPct = Math.round(((r.strongBuy + r.buy) / total) * 100)

    const block = el('div', 'pdp-sentiment-block')
    const topRow = el('div', 'pdp-sentiment-top')
    const labelEl = el('span', `pdp-sentiment-label ${sentimentCls}`)
    labelEl.appendChild(txt(`📊 ${sentimentLabel.toUpperCase()}`))
    const metaEl = el('span', 'pdp-sentiment-meta')
    metaEl.appendChild(txt(`${total} analysts · ${bullishPct}% bullish`))
    topRow.appendChild(labelEl)
    topRow.appendChild(metaEl)
    block.appendChild(topRow)

    const bar = el('div', 'pdp-analyst-bar pdp-analyst-bar--tall')
    const segments: [string, number, string][] = [
      ['pdp-analyst-bar__sb', r.strongBuy, `Strong Buy: ${r.strongBuy}`],
      ['pdp-analyst-bar__b',  r.buy,       `Buy: ${r.buy}`],
      ['pdp-analyst-bar__h',  r.hold,      `Hold: ${r.hold}`],
      ['pdp-analyst-bar__s',  r.sell,      `Sell: ${r.sell}`],
      ['pdp-analyst-bar__ss', r.strongSell,`Strong Sell: ${r.strongSell}`],
    ]
    for (const [cls, count, title] of segments) {
      if (count > 0) {
        const seg = el('div', cls)
        seg.style.flex = String(count / total)
        seg.title = title
        bar.appendChild(seg)
      }
    }
    block.appendChild(bar)

    const countRow = el('div', 'pdp-sentiment-counts')
    countRow.appendChild(txt(
      `${r.strongBuy > 0 ? `SB:${r.strongBuy} ` : ''}B:${r.buy}  H:${r.hold}  S:${r.sell}${r.strongSell > 0 ? `  SS:${r.strongSell}` : ''}`
    ))
    block.appendChild(countRow)
    container.appendChild(block)
  } else {
    const block = el('div', 'pdp-sentiment-block')
    const labelEl = el('span', 'pdp-sentiment-label pdp-sentiment--neut')
    labelEl.appendChild(txt('📊 Analyst consensus'))
    const metaEl = el('span', 'pdp-sentiment-meta')
    metaEl.appendChild(txt('—'))
    const topRow = el('div', 'pdp-sentiment-top')
    topRow.appendChild(labelEl)
    topRow.appendChild(metaEl)
    block.appendChild(topRow)
    container.appendChild(block)
  }

  // Earnings history appears after analyst sentiment
  if (earningsBlock) container.appendChild(earningsBlock)

  // ── News (3 latest) ──────────────────────────────────────────
  if (!opts.skipNews) {
  const news3 = signals.news.slice(0, 3)
  const newsHeader = el('div', 'pdp-news-header')
  newsHeader.appendChild(txt('📰 Latest News'))
  container.appendChild(newsHeader)
  if (news3.length > 0) {
    for (const item of news3) {
      // Entire card is a link when URL is available
      const href = safeExternalUrl(item.url)
      const card = href
        ? (() => {
            const a = document.createElement('a')
            a.href = href
            a.target = '_blank'
            a.rel = 'noopener noreferrer'
            a.className = 'pdp-news-card'
            return a
          })()
        : el('div', 'pdp-news-card pdp-news-card--nolink')

      // Source + relative time
      const meta = el('div', 'pdp-news-meta')
      const srcEl = el('span', 'pdp-news-source')
      srcEl.appendChild(txt(item.source || 'News'))
      const timeEl = el('span', 'pdp-news-time')
      timeEl.appendChild(txt(fmtRelTime(item.datetime)))
      meta.appendChild(srcEl)
      meta.appendChild(timeEl)
      card.appendChild(meta)

      // Headline
      const hl = el('div', 'pdp-news-headline')
      hl.appendChild(txt(item.headline))
      card.appendChild(hl)

      // Summary (truncated)
      if (item.summary) {
        const smry = el('div', 'pdp-news-summary')
        smry.appendChild(txt(item.summary.length > 130 ? item.summary.slice(0, 127) + '…' : item.summary))
        card.appendChild(smry)
      }

      container.appendChild(card)
    }
  } else {
    const empty = el('div', 'pdp-news-empty')
    empty.appendChild(txt('No recent news'))
    container.appendChild(empty)
  }
  } // end !skipNews

  if (!opts.skipInsiders) renderInsiders(container, signals.insiders)
}
