// The news column.

import type { SignalsData } from '../../types/integrations.js'
import { safeExternalUrl } from '@utils/dom'
import { el, fmtRelTime, txt } from './dom'

export function renderNewsColumn(container: HTMLElement, signals: SignalsData): void {
  container.textContent = ''

  const header = el('div', 'pdp-section-header')
  header.appendChild(txt('News & Insider Activity'))
  container.appendChild(header)

  // ── News ──────────────────────────────────────────────────────
  const newsHeader = el('div', 'pdp-news-header')
  newsHeader.appendChild(txt('📰 Latest News'))
  container.appendChild(newsHeader)

  const newsItems = signals.news.slice(0, 5)
  if (newsItems.length > 0) {
    for (const item of newsItems) {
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

      const meta = el('div', 'pdp-news-meta')
      const srcEl = el('span', 'pdp-news-source')
      srcEl.appendChild(txt(item.source || 'News'))
      const timeEl = el('span', 'pdp-news-time')
      timeEl.appendChild(txt(fmtRelTime(item.datetime)))
      meta.appendChild(srcEl)
      meta.appendChild(timeEl)
      card.appendChild(meta)

      const hl = el('div', 'pdp-news-headline')
      hl.appendChild(txt(item.headline))
      card.appendChild(hl)

      if (item.summary) {
        const smry = el('div', 'pdp-news-summary')
        smry.appendChild(txt(item.summary.length > 160 ? item.summary.slice(0, 157) + '…' : item.summary))
        card.appendChild(smry)
      }

      container.appendChild(card)
    }
  } else {
    const empty = el('div', 'pdp-news-empty')
    empty.appendChild(txt('No recent news'))
    container.appendChild(empty)
  }

  // ── Insider Activity ─────────────────────────────────────────
  const insiders = signals.insiderTransactions
  const insiderHeader = el('div', 'pdp-insider-header')
  insiderHeader.appendChild(txt('👤 Insider Activity'))
  container.appendChild(insiderHeader)

  if (insiders.length > 0) {
    const codeLabel: Record<string, string> = {
      P: 'Open Market Buy', S: 'Open Market Sale',
      A: 'Award/Grant', M: 'Exercise', F: 'Tax Withholding',
      D: 'Disposition', C: 'Conversion', W: 'Gift/Will', I: 'Discretionary',
    }
    const openMarket = insiders.filter(t => t.transactionCode === 'P' || t.transactionCode === 'S')
    const mechanical = insiders.filter(t => t.transactionCode !== 'P' && t.transactionCode !== 'S')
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
      const typeEl = el('span', isMech ? 'pdp-insider-type-mech' : isBuy ? 'pdp-insider-type-buy' : 'pdp-insider-type-sell')
      typeEl.appendChild(txt(t.transactionCode ? (codeLabel[t.transactionCode] ?? t.transactionCode) : t.transactionType))
      row.appendChild(typeEl)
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
}
