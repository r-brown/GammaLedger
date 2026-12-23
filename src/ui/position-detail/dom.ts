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

export function attachScorePillTooltip(
  pill: HTMLElement,
  title: string,
  explanation: string,
  inputs: TooltipRow[],
  gradeRows: TooltipRow[]
): void {
  function d(tag: string, cls?: string): HTMLElement {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    return e
  }

  const tooltip = d('div', 'formula-tooltip')
  tooltip.setAttribute('role', 'tooltip')

  const titleEl = d('div', 'formula-tooltip__title')
  titleEl.textContent = title
  tooltip.appendChild(titleEl)

  const expSec = d('div', 'formula-tooltip__section')
  const expEl = d('div', 'formula-tooltip__explanation')
  expEl.textContent = explanation
  expSec.appendChild(expEl)
  tooltip.appendChild(expSec)

  if (inputs.length > 0) {
    const inputSec = d('div', 'formula-tooltip__section')
    const inputLbl = d('div', 'formula-tooltip__label')
    inputLbl.textContent = 'Inputs'
    inputSec.appendChild(inputLbl)
    const vars = d('div', 'formula-tooltip__variables')
    for (const r of inputs) {
      const row = d('div', 'formula-tooltip__variable')
      const name = d('span', 'formula-tooltip__variable-name')
      name.textContent = r.label
      const val = d('span', 'formula-tooltip__variable-value')
      val.textContent = r.value
      row.appendChild(name)
      row.appendChild(val)
      vars.appendChild(row)
    }
    inputSec.appendChild(vars)
    tooltip.appendChild(inputSec)
  }

  if (gradeRows.length > 0) {
    const gradeSec = d('div', 'formula-tooltip__section')
    const gradeLbl = d('div', 'formula-tooltip__label')
    gradeLbl.textContent = 'Grade thresholds'
    gradeSec.appendChild(gradeLbl)
    const vars = d('div', 'formula-tooltip__variables')
    for (const r of gradeRows) {
      const row = d('div', 'formula-tooltip__variable')
      const name = d('span', 'formula-tooltip__variable-name')
      name.textContent = r.label
      const val = d('span', 'formula-tooltip__variable-value')
      val.textContent = r.value
      row.appendChild(name)
      row.appendChild(val)
      vars.appendChild(row)
    }
    gradeSec.appendChild(vars)
    tooltip.appendChild(gradeSec)
  }

  document.body.appendChild(tooltip)

  const show = (): void => {
    const rect = pill.getBoundingClientRect()
    const ttRect = tooltip.getBoundingClientRect()
    let top = rect.top - ttRect.height - 10
    if (top < 8) top = rect.bottom + 10
    let left = rect.left
    if (left + 420 > window.innerWidth - 8) left = window.innerWidth - 428
    if (left < 8) left = 8
    tooltip.style.top = `${top}px`
    tooltip.style.left = `${left}px`
    tooltip.classList.add('is-visible')
  }
  const hide = (): void => tooltip.classList.remove('is-visible')
  pill.style.cursor = 'help'
  pill.addEventListener('mouseenter', show)
  pill.addEventListener('mouseleave', hide)
}
