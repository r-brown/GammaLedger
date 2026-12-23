// The signals column: earnings, ratings and insider trades.

import type { SignalsData, EarningsSurprise } from '../../types/integrations.js'
import { safeExternalUrl } from '@utils/dom'
import { el, fmtRelTime, txt } from './dom'
import { buildEarningsDotPlot } from './charts'

/** Quarters that met or beat the estimate, out of those with a reported result. */
export function countEarningsBeats(earnings: EarningsSurprise[]): { beats: number; reported: number } {
  const surprises = earnings.map(q => q.surprisePercent).filter((v): v is number => v !== null)
  return { beats: surprises.filter(v => v >= 0).length, reported: surprises.length }
}

export function renderSignalsColumn(
  container: HTMLElement,
  signals: SignalsData,
  livePrice: number | null,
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

  // ── Insider Activity ─────────────────────────────────────────
  if (!opts.skipInsiders) {
  const insiders = signals.insiderTransactions
  const insiderHeader = el('div', 'pdp-insider-header')
  insiderHeader.appendChild(txt('👤 Insider Activity'))
  container.appendChild(insiderHeader)

  if (insiders.length > 0) {
    // Classify: open-market (P/S) vs mechanical (awards, exercises, tax)
    const codeLabel: Record<string, string> = {
      P: 'Open Market Buy', S: 'Open Market Sale',
      A: 'Award/Grant', M: 'Exercise', F: 'Tax Withholding',
      D: 'Disposition', C: 'Conversion', W: 'Gift/Will', I: 'Discretionary',
    }
    const openMarket = insiders.filter(t => t.transactionCode === 'P' || t.transactionCode === 'S')
    const mechanical = insiders.filter(t => t.transactionCode !== 'P' && t.transactionCode !== 'S')

    // Summary — open-market buys/sells only (highest conviction)
    const omBuys = openMarket.filter(t => t.transactionCode === 'P')
    const omSells = openMarket.filter(t => t.transactionCode === 'S')
    const netValue = openMarket.reduce((sum, t) => {
      const sign = t.transactionCode === 'P' ? 1 : -1
      return sum + sign * (t.value ?? 0)
    }, 0)

    const summaryRow = el('div', 'pdp-insider-summary')
    if (openMarket.length > 0) {
      if (omBuys.length > 0) {
        const b = el('span', 'pdp-insider-buy')
        b.appendChild(txt(`${omBuys.length} open-mkt buy`))
        summaryRow.appendChild(b)
      }
      if (omBuys.length > 0 && omSells.length > 0) {
        const sep = el('span', 'pdp-insider-sep'); sep.appendChild(txt(' · '))
        summaryRow.appendChild(sep)
      }
      if (omSells.length > 0) {
        const s = el('span', 'pdp-insider-sell')
        s.appendChild(txt(`${omSells.length} open-mkt sell`))
        summaryRow.appendChild(s)
      }
      if (netValue !== 0) {
        const sep2 = el('span', 'pdp-insider-sep'); sep2.appendChild(txt(' · '))
        summaryRow.appendChild(sep2)
        const netEl = el('span', netValue > 0 ? 'pdp-insider-net-buy' : 'pdp-insider-net-sell')
        const absM = Math.abs(netValue) / 1_000_000
        netEl.appendChild(txt(`Net ${netValue > 0 ? '+' : '−'}${absM >= 0.1 ? `$${absM.toFixed(1)}M` : `$${Math.round(Math.abs(netValue) / 1000)}K`}`))
        summaryRow.appendChild(netEl)
      }
    } else {
      const mech = el('span', 'pdp-insider-muted')
      mech.appendChild(txt(`${insiders.length} mechanical transactions (awards/exercises)`))
      summaryRow.appendChild(mech)
    }
    container.appendChild(summaryRow)

    // Individual rows — open-market first (up to 3), then mechanical (up to 2)
    const toShow = [
      ...openMarket.slice(0, 3),
      ...mechanical.slice(0, Math.max(0, 4 - openMarket.slice(0, 3).length)),
    ].slice(0, 4)

    for (const t of toShow) {
      const isBuy = t.transactionCode === 'P' || (t.transactionCode === null && t.transactionType === 'Buy')
      const isMech = t.transactionCode !== 'P' && t.transactionCode !== 'S'
      const row = el('div', 'pdp-insider-row')

      const dot = el('span',
        isMech ? 'pdp-insider-dot pdp-insider-dot--mech' :
        isBuy  ? 'pdp-insider-dot pdp-insider-dot--buy' :
                 'pdp-insider-dot pdp-insider-dot--sell')
      row.appendChild(dot)

      const nameEl = el('span', 'pdp-insider-name')
      const parts = t.name.trim().split(/\s+/)
      nameEl.appendChild(txt(parts.length > 1 ? `${parts[0][0]}. ${parts[parts.length - 1]}` : (parts[0] ?? t.name)))
      row.appendChild(nameEl)

      // Transaction type label
      const typeEl = el('span', isMech ? 'pdp-insider-type-mech' : isBuy ? 'pdp-insider-type-buy' : 'pdp-insider-type-sell')
      typeEl.appendChild(txt(t.transactionCode ? (codeLabel[t.transactionCode] ?? t.transactionCode) : t.transactionType))
      row.appendChild(typeEl)

      // Shares + value
      if (t.share !== null) {
        const shrEl = el('span', 'pdp-insider-shares')
        shrEl.appendChild(txt(`${t.share >= 1000 ? `${(t.share / 1000).toFixed(1)}K` : String(t.share)} sh`))
        row.appendChild(shrEl)
      }
      if (t.value !== null && t.value > 0) {
        const valEl = el('span', isMech ? 'pdp-insider-val-mech' : isBuy ? 'pdp-insider-val-buy' : 'pdp-insider-val-sell')
        const absM = Math.abs(t.value) / 1_000_000
        valEl.appendChild(txt(absM >= 0.1 ? `$${absM.toFixed(1)}M` : `$${Math.round(Math.abs(t.value) / 1000)}K`))
        row.appendChild(valEl)
      }
      if (t.isDerivative) {
        const derEl = el('span', 'pdp-insider-derivative')
        derEl.appendChild(txt('deriv.'))
        row.appendChild(derEl)
      }

      const dateEl = el('span', 'pdp-insider-date')
      dateEl.appendChild(txt(t.filingDate))
      row.appendChild(dateEl)

      container.appendChild(row)
    }
  } else {
    const empty = el('div', 'pdp-insider-empty')
    empty.appendChild(txt('No recent insider activity'))
    container.appendChild(empty)
  }
  } // end !skipInsiders

}
