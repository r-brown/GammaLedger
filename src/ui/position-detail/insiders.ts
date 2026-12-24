// Insider trades: what directors and officers bought and sold on the market.

import type { InsiderActivity } from '../../types/integrations.js'
import { el, txt } from './dom'

const MAX_ROWS = 4
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function dollars(value: number): string {
  if (value >= 100_000_000) return `$${Math.round(value / 1_000_000)}M`
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`
  return value >= 1000 ? `$${Math.round(value / 1000)}K` : `$${Math.round(value)}`
}

/** Filings are written in capitals, surname first. The order is kept: nothing says where a surname ends. */
const readable = (name: string) => name.trim().toLowerCase().replace(/(^|[\s'-])\p{L}/gu, letter => letter.toUpperCase())

function span(className: string, text: string): HTMLElement {
  const element = el('span', className)
  element.appendChild(txt(text))
  return element
}

function buildSummary({ openMarket }: InsiderActivity): HTMLElement {
  const buys = openMarket.filter(trade => trade.code === 'P')
  const sales = openMarket.filter(trade => trade.code === 'S')
  const summary = el('div', 'pdp-insider-summary')
  const parts: HTMLElement[] = []
  if (buys.length) parts.push(span('pdp-insider-buy', plural(buys.length, 'purchase')))
  if (sales.length) parts.push(span('pdp-insider-sell', plural(sales.length, 'sale')))
  // Without every price the sum would be wrong.
  if (openMarket.every(trade => trade.value !== null)) {
    const net = openMarket.reduce((sum, trade) => sum + (trade.code === 'P' ? 1 : -1) * trade.value!, 0)
    if (net) parts.push(span(net > 0 ? 'pdp-insider-net-buy' : 'pdp-insider-net-sell', `Net ${net > 0 ? '+' : '−'}${dollars(Math.abs(net))}`))
  }
  parts.forEach((part, index) => {
    if (index) summary.appendChild(span('pdp-insider-sep', '\u00a0·\u00a0'))
    summary.appendChild(part)
  })
  return summary
}

export function renderInsiders(container: HTMLElement, insiders: InsiderActivity): void {
  const header = el('div', 'pdp-insider-header')
  header.appendChild(txt('👤 Insider trades, last 90 days'))
  container.appendChild(header)

  const { openMarket, others } = insiders
  if (openMarket.length) container.appendChild(buildSummary(insiders))
  else container.appendChild(span('pdp-insider-empty', 'No purchases or sales on the market'))

  for (const trade of openMarket.slice(0, MAX_ROWS)) {
    const kind = trade.code === 'P' ? 'buy' : 'sell'
    const row = el('div', 'pdp-insider-row')
    const name = span('pdp-insider-name', readable(trade.name))
    name.title = readable(trade.name)
    row.append(el('span', `pdp-insider-dot pdp-insider-dot--${kind}`), name)
    row.appendChild(span(`pdp-insider-type-${kind}`, trade.code === 'P' ? 'Bought' : 'Sold'))
    if (trade.shares !== null) {
      row.appendChild(span('pdp-insider-shares', `${trade.shares >= 1000 ? `${(trade.shares / 1000).toFixed(1)}K` : trade.shares} sh`))
    }
    if (trade.value !== null) row.appendChild(span(`pdp-insider-val-${kind}`, dollars(trade.value)))
    row.appendChild(span('pdp-insider-date', trade.date))
    container.appendChild(row)
  }
  const more = openMarket.length - MAX_ROWS
  const rest = [more > 0 ? `${more} more` : '', others ? `${others} awards, exercises and other filings` : ''].filter(Boolean)
  if (rest.length) {
    const line = el('div', 'pdp-insider-muted')
    line.appendChild(txt(`+ ${rest.join(' · ')}`))
    container.appendChild(line)
  }
}
