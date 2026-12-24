// Small building blocks of the detail panel: elements, number formats and the score tooltip.

export function el(tag: string, className?: string): HTMLElement {
  const e = document.createElement(tag)
  if (className) e.className = className
  return e
}

export function txt(text: string): Text {
  return document.createTextNode(text)
}

export function fmtPct(v: number | null, showSign = false): string {
  if (v === null) return '—'
  const sign = showSign && v > 0 ? '+' : ''
  return `${sign}${v.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`
}

export function fmtCap(millions: number | null): string {
  if (millions === null) return '—'
  if (millions >= 1_000_000) return `$${(millions / 1_000_000).toFixed(2)}T`
  if (millions >= 1000) return `$${(millions / 1000).toFixed(1)}B`
  return `$${millions.toFixed(0)}M`
}

export function fmtRelTime(unixSec: number): string {
  const diffMs = Date.now() - unixSec * 1000
  const days = Math.floor(diffMs / 86_400_000)
  if (days === 0) return 'today'
  if (days === 1) return '1d ago'
  if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30)
  return `${months}mo ago`
}

export function makeKV(label: string, value: string, pos = false, neg = false): HTMLElement {
  const wrap = el('div', 'pdp-kv')
  const l = el('div', 'pdp-kv-label')
  l.appendChild(txt(label))
  const v = el('div', `pdp-kv-value${pos ? ' pdp-kv-value--pos' : neg ? ' pdp-kv-value--neg' : ''}`)
  v.appendChild(txt(value))
  wrap.appendChild(l)
  wrap.appendChild(v)
  return wrap
}

interface TooltipRow { label: string; value: string }

function tooltipSection(label: string | null, ...content: HTMLElement[]): HTMLElement {
  const section = el('div', 'formula-tooltip__section')
  if (label) {
    const heading = el('div', 'formula-tooltip__label')
    heading.textContent = label
    section.appendChild(heading)
  }
  section.append(...content)
  return section
}

function tooltipText(text: string, className = 'formula-tooltip__explanation'): HTMLElement {
  const element = el('div', className)
  element.textContent = text
  return element
}

function tooltipRows(rows: TooltipRow[]): HTMLElement {
  const list = el('div', 'formula-tooltip__variables')
  for (const { label, value } of rows) {
    const row = el('div', 'formula-tooltip__variable')
    row.append(tooltipText(label, 'formula-tooltip__variable-name'), tooltipText(value, 'formula-tooltip__variable-value'))
    list.appendChild(row)
  }
  return list
}

/** Removes the open score tooltip: a badge that is redrawn under the pointer never sees it leave. */
export function hideScoreTooltip(): void {
  document.querySelector('.formula-tooltip[data-role="score-tooltip"]')?.remove()
}

/** Explains a badge on hover and on keyboard focus: why this grade, the figures, and the limits. */
export function attachScorePillTooltip(
  pill: HTMLElement,
  title: string,
  explanation: string,
  inputs: TooltipRow[],
  gradeRows: TooltipRow[],
  extra: { reason?: string; note?: string } = {}
): void {
  const build = (): HTMLElement => {
    const tooltip = el('div', 'formula-tooltip')
    tooltip.setAttribute('role', 'tooltip')
    tooltip.dataset.role = 'score-tooltip'
    tooltip.append(tooltipText(title, 'formula-tooltip__title'), tooltipSection(null, tooltipText(explanation)))
    if (extra.reason) tooltip.append(tooltipSection('Why', tooltipText(extra.reason, 'formula-tooltip__formula')))
    if (inputs.length > 0) tooltip.append(tooltipSection('Figures', tooltipRows(inputs)))
    if (gradeRows.length > 0) tooltip.append(tooltipSection('Grade limits', tooltipRows(gradeRows)))
    if (extra.note) tooltip.append(tooltipSection(null, tooltipText(extra.note)))
    return tooltip
  }

  const show = (): void => {
    hideScoreTooltip()
    const tooltip = build()
    document.body.appendChild(tooltip)
    const rect = pill.getBoundingClientRect()
    const { width, height } = tooltip.getBoundingClientRect()
    const above = rect.top - height - 10
    const top = above >= 8 ? above : Math.max(8, Math.min(rect.bottom + 10, window.innerHeight - height - 8))
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    tooltip.style.top = `${top}px`
    tooltip.style.left = `${left}px`
    tooltip.classList.add('is-visible')
  }
  pill.style.cursor = 'help'
  pill.tabIndex = 0
  pill.addEventListener('mouseenter', show)
  pill.addEventListener('mouseleave', hideScoreTooltip)
  pill.addEventListener('focus', show)
  pill.addEventListener('blur', hideScoreTooltip)
}
