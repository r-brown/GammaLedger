// The Dividends card: what the trade received, payment by payment, and what that did to the
// cost of a share.

import { costPerShare, dividendPayments, perShareOf, shareCostPercent, sharesOn, type CostPerShare, type DividendPayment } from '@trades/dividend-rows'
import { dividendsOf, sumDividends } from '@trades/dividends'
import { focusDividendEntry } from '@trades/dividend-table'
import { formatCurrency } from '@utils/formatting'
import type { PositionDetailPanelContext } from './context'
import { el, txt } from './dom'

const NONE = '—'
/** More bars than this get too narrow to read. The table lists every payment. */
const CHART_PAYMENTS = 12

type Tone = 'pos' | 'neg' | ''
interface Payment { date: string; day: string; gross: number | null; tax: number | null; net: number; rate: number | null; total: number }

const signed = (amount: number) => formatCurrency(amount, { signed: true })
/** Under a bar there is no room for cents after four digits. The table has them. */
const barText = (amount: number) => formatCurrency(amount, { signed: true, decimals: Math.abs(amount) < 1000 ? 2 : 0 })
const toneOf = (amount: number): Tone => amount > 0 ? 'pos' : amount < 0 ? 'neg' : ''

function node(tag: string, className: string, ...content: (Node | string)[]): HTMLElement {
  const element = el(tag, className)
  element.append(...content.map(part => typeof part === 'string' ? txt(part) : part))
  return element
}

/** The payments oldest first, each with the net of all payments up to it. */
function paymentsOf(context: PositionDetailPanelContext, payments: DividendPayment[], legs: unknown): Payment[] {
  let total = 0
  return payments.map(({ date, gross, tax }) => {
    const net = sumDividends([gross, tax].filter(entry => entry !== undefined))
    total = sumDividends([{ date, amount: total }, { date, amount: net }])
    return {
      date,
      day: date ? context.formatDate(date) : NONE,
      gross: gross?.amount ?? null,
      tax: tax?.amount ?? null,
      net,
      rate: gross && date ? perShareOf(gross.amount, sharesOn(legs, date)) : null,
      total
    }
  })
}

function figure(label: string, value: string, tone: Tone = ''): HTMLElement {
  return node('div', 'pdp-dividends__figure',
    node('div', 'pdp-kv-label', label),
    node('div', `pdp-dividends__value${tone ? ` pdp-kv-value--${tone}` : ''}`, value))
}

function figures(payments: Payment[], percent: number | null): HTMLElement {
  const sum = (amounts: (number | null)[]) => sumDividends(amounts.map(amount => ({ date: '', amount: amount ?? 0 })))
  const net = sum(payments.map(payment => payment.net))
  const tax = sum(payments.map(payment => payment.tax))
  return node('div', 'pdp-dividends__figures',
    figure('Net received', signed(net), toneOf(net)),
    figure('Gross', formatCurrency(sum(payments.map(payment => payment.gross)))),
    figure('Tax withheld', signed(tax), toneOf(tax)),
    ...(percent === null ? [] : [figure('Net on current share cost', `${percent.toFixed(2)}%`)]))
}

/** Net of each payment, with the tax held back on top of it. */
function chart(payments: Payment[]): HTMLElement[] {
  if (payments.length < 2 || payments.some(({ gross }) => gross !== null && gross < 0)) return []
  const shown = payments.slice(-CHART_PAYMENTS)
  const largest = Math.max(...shown.map(({ gross, tax }) => Math.max(gross ?? 0, -(tax ?? 0))))
  const height = (amount: number) => `${Math.round(Math.max(0, amount) / largest * 1000) / 10}%`
  const part = (className: string, amount: number) => {
    const span = el('span', className)
    span.style.height = height(amount)
    return span
  }
  const root = node('div', 'pdp-dividends__chart', ...shown.map(({ day, tax, net }) => node('div', 'pdp-dividends__column',
    node('div', 'pdp-dividends__net', barText(net)),
    node('div', 'pdp-dividends__bar', part('pdp-dividends__tax', -(tax ?? 0)), part('pdp-dividends__paid', net)),
    node('div', 'pdp-kv-label', day))))
  root.setAttribute('role', 'img')
  root.setAttribute('aria-label', `Net dividend per payment: ${shown.map(({ day, net }) => `${day} ${signed(net)}`).join(', ')}`)
  const key = (className: string, label: string) => node('span', `pdp-dividends__key ${className}`, label)
  return [root, node('div', 'pdp-dividends__legend pdp-kv-label', key('pdp-dividends__key--paid', 'Net'), key('pdp-dividends__key--tax', 'Tax withheld'))]
}

function table(payments: Payment[]): HTMLElement {
  const headings = ['Paid', 'Per share ≈', 'Gross', 'Tax', 'Net', 'Total so far'].map(label => {
    const heading = node('th', '', label)
    heading.setAttribute('scope', 'col')
    return heading
  })
  const rows = [...payments].reverse().map(({ day, rate, gross, tax, net, total }) => node('tr', '', ...[
    day,
    rate === null ? NONE : formatCurrency(rate, { decimals: Math.abs(rate * 100 - Math.round(rate * 100)) < 1e-6 ? 2 : 4 }),
    gross === null ? NONE : formatCurrency(gross),
    tax === null ? NONE : signed(tax),
    signed(net),
    formatCurrency(total)
  ].map(text => node('td', '', text))))
  return node('div', 'pdp-dividends__table-wrap',
    node('table', 'pdp-dividends__table', node('thead', '', node('tr', '', ...headings)), node('tbody', '', ...rows)))
}

/** Paid for a share, what came off it, and what is left. */
function costLines({ paid, premium, dividends, effective }: CostPerShare): HTMLElement {
  // Bars only while each step goes down from the price paid.
  const hasBars = paid > 0 && premium >= 0 && dividends >= 0 && effective >= 0
  const line = (label: string, value: string, kind: string, from: number, width: number) => {
    const row = node('div', `pdp-dividends__step pdp-dividends__step--${kind}`,
      node('div', 'pdp-dividends__step-text', node('span', '', label), node('strong', '', value)))
    if (hasBars) {
      const bar = el('div', 'pdp-dividends__step-bar')
      bar.setAttribute('aria-hidden', 'true')
      bar.style.marginLeft = `${from / paid * 100}%`
      bar.style.width = `${width / paid * 100}%`
      row.append(bar)
    }
    return row
  }
  return node('div', 'pdp-dividends__cost',
    node('div', 'pdp-section-header', 'Cost per share'),
    line('Paid for shares', formatCurrency(paid), 'paid', 0, paid),
    line('Option premium', signed(-premium), 'premium', effective + dividends, premium),
    line('Dividends, net', signed(-dividends), 'dividends', effective, dividends),
    line('Effective cost', formatCurrency(effective), 'effective', 0, effective),
    node('p', 'pdp-position-note', 'Premium includes options that are still open. Figures are rounded to cents.'))
}

function editButton(context: PositionDetailPanelContext, id: unknown): HTMLElement {
  const button = node('button', 'btn btn--sm btn--primary', 'Edit dividends')
  button.setAttribute('type', 'button')
  button.addEventListener('click', () => {
    context.editTrade?.(id)
    // Not when the trade did not open: the user kept a new trade they had started.
    if (context.currentEditingId === id) focusDividendEntry()
  })
  return button
}

/** Fills the card, or removes it when the trade has no dividends. */
export function renderDividendCard(container: HTMLElement, context: PositionDetailPanelContext, trade: Record<string, unknown>): void {
  const dividends = dividendsOf(trade)
  if (!dividends.length) {
    container.remove()
    return
  }
  const grouped = dividendPayments(dividends, trade.legs)
  const payments = paymentsOf(context, grouped, trade.legs)
  const total = sumDividends(dividends)
  const basis = context.computeWheelEffectiveCostBasis?.(trade)
  const cost = basis ? costPerShare(basis, total) : null
  const percent = basis ? shareCostPercent(basis, grouped, trade.legs, total) : null

  container.replaceChildren(
    node('div', 'pdp-dividends__main',
      node('div', 'pdp-section-header', 'Dividends'),
      figures(payments, percent),
      ...chart(payments),
      table(payments),
      editButton(context, trade.id)),
    ...(cost ? [costLines(cost)] : []))
}
