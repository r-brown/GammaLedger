// "Needs attention" at the top of the dashboard: the positions to act on or look at today.
// The full findings of every position stay behind the dot in the positions table.

import type { AttentionItem } from '../attention.js'

const MAX_ROWS = 5
const LABELS: Record<number, string> = { 3: 'Act now', 2: 'Look today' }

function span(className: string, text: string): HTMLSpanElement {
    const element = document.createElement('span')
    element.className = className
    element.textContent = text
    return element
}

function buildRow(item: AttentionItem, open: (tradeId: string) => void): HTMLLIElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'attention-row'
    button.append(
        span(`attention-row__level attention-row__level--${item.severity}`, LABELS[item.severity]),
        span('attention-row__ticker', item.ticker),
        span('attention-row__strategy', item.strategy),
        span('attention-row__reason', item.reasons.join(', ')),
        span('attention-row__action', item.findings[0].action)
    )
    button.addEventListener('click', () => open(item.tradeId))
    const row = document.createElement('li')
    row.append(button)
    return row
}

export function renderAttentionList(items: Iterable<AttentionItem>, open: (tradeId: string) => void): void {
    const root = document.getElementById('attention-list')
    if (!root) return
    const urgent = [...items].filter(item => item.severity >= 2)
    root.hidden = urgent.length === 0
    root.replaceChildren()
    if (!urgent.length) return

    const heading = document.createElement('h2')
    heading.className = 'attention-list__title'
    heading.textContent = 'Needs attention'
    const list = document.createElement('ul')
    list.className = 'attention-list__rows'
    list.append(...urgent.slice(0, MAX_ROWS).map(item => buildRow(item, open)))
    root.append(heading, list)
    const more = urgent.length - MAX_ROWS
    if (more > 0) root.append(span('attention-list__more', `${more} more ${more === 1 ? 'is' : 'are'} marked in the table below.`))
}
