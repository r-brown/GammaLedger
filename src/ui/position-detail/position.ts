// The position section: how the open part of a trade stands and what it can still end with.

import { positionOutlook, type PositionOutlook } from '../../calculations/position-outlook.js'
import { daysBetweenIso } from '../../calculations/market-facts.js'
import type { PayoffPosition } from '../../calculations/payoff.js'
import type { PositionDetailPanelContext } from './context'
import { el, fmtPct, txt } from './dom'
import { dividendPayments } from '@trades/dividend-rows'
import { dividendsOf, sumDividends } from '@trades/dividends'
import { todayISO } from '@utils/dates'

type Tone = 'pos' | 'neg' | 'warn' | ''
interface Tile { label: string; lines: Array<{ text: string; tone?: Tone; small?: boolean }> }

const toneOf = (value: number): Tone => value > 0 ? 'pos' : value < 0 ? 'neg' : ''
const strikeText = (strike: number) => `$${strike.toLocaleString('en-US', { maximumFractionDigits: 3 })}`

function legLines(leg: PayoffPosition, price: number | null): Tile['lines'] {
  const count = Math.abs(leg.net).toLocaleString('en-US')
  if (leg.type === 'STOCK') return [{ text: `${leg.net < 0 ? 'Short ' : ''}${count} shares` }]
  const name = { text: `${leg.net < 0 ? 'Short' : 'Long'} ${count} × ${strikeText(leg.strike)} ${leg.type.toLowerCase()}` }
  if (price === null) return [name]
  const inside = leg.type === 'PUT' ? leg.strike - price : price - leg.strike
  // Only a short option in the money is a problem: it can be assigned.
  return [name, inside > 0
    ? { text: `$${inside.toFixed(2)} in the money`, small: true, tone: leg.net < 0 ? 'warn' : '' }
    : { text: `${fmtPct(-inside / price * 100)} out of the money`, small: true }]
}

function resultTile(label: string, value: number | 'unlimited' | null, format: (value: number) => string, whenUnlimited: Tone): Tile[] {
  if (value === null) return []
  return [{ label, lines: [value === 'unlimited' ? { text: 'Unlimited', tone: whenUnlimited } : { text: format(value), tone: toneOf(value) }] }]
}

function breakEvenTile({ breakEvens, severalExpirations }: PositionOutlook, price: number | null): Tile {
  const label = 'Break-even'
  if (severalExpirations) return { label, lines: [{ text: 'Depends on what the later option is worth then', small: true }] }
  if (!breakEvens.length) return { label, lines: [{ text: 'None' }] }
  return {
    label,
    lines: breakEvens.flatMap(value => {
      const distance = price === null ? null : (value - price) / price * 100
      return [
        { text: `$${value.toFixed(2)}` },
        ...(distance === null ? [] : [{ text: `${fmtPct(Math.abs(distance))} ${distance < 0 ? 'below' : 'above'} the price`, small: true }])
      ]
    })
  }
}

function dateTiles(context: PositionDetailPanelContext, ticker: string, expiration: string | null): Tile[] {
  const today = todayISO(context.currentDate ?? new Date())
  const tiles: Tile[] = []
  if (expiration) {
    const days = daysBetweenIso(today, expiration)
    tiles.push({ label: 'Expiration', lines: [{ text: context.formatDate(expiration) }, { text: days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'}`, small: true }] })
  }
  const earnings = context.earningsMap?.get(ticker)?.date
  if (earnings && earnings >= today) {
    const before = expiration !== null && earnings <= expiration
    tiles.push({
      label: 'Next earnings',
      lines: [{ text: context.formatDate(earnings) }, ...(expiration ? [{ text: `${before ? 'before' : 'after'} expiration`, small: true, tone: before ? 'warn' as const : '' as const }] : [])]
    })
  }
  return tiles
}

function buildTile({ label, lines }: Tile): HTMLElement {
  const tile = el('div', 'pdp-position-tile')
  const heading = el('div', 'pdp-kv-label')
  heading.appendChild(txt(label))
  tile.appendChild(heading)
  for (const { text, tone, small } of lines) {
    const line = el('div', `${small ? 'pdp-position-note' : 'pdp-position-value'}${tone ? ` pdp-kv-value--${tone}` : ''}`)
    line.appendChild(txt(text))
    tile.appendChild(line)
  }
  return tile
}

function dividendTile(context: PositionDetailPanelContext, trade: Record<string, unknown>): Tile[] {
  const dividends = dividendsOf(trade)
  if (!dividends.length) return []
  const total = sumDividends(dividends)
  // A payment and the tax on it are two entries.
  const count = dividendPayments(dividends, trade.legs).length
  const last = dividends.at(-1)!.date
  return [{
    label: 'Dividends',
    lines: [
      { text: context.formatCurrency(total), tone: toneOf(total) },
      { text: `${count} payment${count === 1 ? '' : 's'}${last ? `, last ${context.formatDate(last)}` : ''}`, small: true }
    ]
  }]
}

/** Fills the section, or removes it when nothing of the trade is open. */
export function renderPosition(
  container: HTMLElement,
  context: PositionDetailPanelContext,
  ticker: string,
  trade: Record<string, unknown>,
  price: number | null
): void {
  const open = context.isClosedStatus?.(trade.status) ? null : context.getOpenPosition?.(trade)
  if (!open) {
    container.remove()
    return
  }
  const outlook = positionOutlook(open.positions, open.bookedCash, price)
  const money = (value: number) => context.formatCurrency(value)
  const atEnd = outlook.expiration ? ' at expiration' : ''
  const tiles: Tile[] = [
    { label: 'Open now', lines: outlook.legs.flatMap(leg => legLines(leg, price)) },
    ...dateTiles(context, ticker, outlook.expiration),
    breakEvenTile(outlook, price),
    ...resultTile(`Result at today's price`, outlook.atPrice, money, ''),
    ...resultTile(`Best${atEnd}`, outlook.best, money, 'pos'),
    ...resultTile(`Worst${atEnd}`, outlook.worst, money, 'neg'),
    ...resultTile('Realized so far', context.calculateRealizedPL?.(trade) ?? null, money, ''),
    ...dividendTile(context, trade)
  ]

  container.textContent = ''
  const header = el('div', 'pdp-section-header')
  header.appendChild(txt('Your position'))
  const note = el('span', 'pdp-position-scope')
  note.appendChild(txt(`Whole trade after fees, closed legs${dividendsOf(trade).length ? ' and dividends' : ''} included`))
  header.appendChild(note)
  const grid = el('div', 'pdp-position-grid')
  grid.append(...tiles.map(buildTile))
  container.append(header, grid)
}
