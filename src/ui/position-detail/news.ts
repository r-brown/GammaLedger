// The news column.

import type { SignalsData } from '../../types/integrations.js'
import { safeExternalUrl } from '@utils/dom'
import { el, fmtRelTime, txt } from './dom'
import { renderInsiders } from './insiders'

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

  renderInsiders(container, signals.insiders)
}
