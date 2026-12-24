// The P&L cell of an open position. Only a result at real prices is coloured as profit or loss.

import type { PositionResult } from '@calculations/position-result'

export function createPositionPLCell(result: PositionResult | null, money: (amount: number) => string): HTMLElement {
    const cell = document.createElement('div')
    cell.className = 'position-pl'
    const amount = document.createElement('span')
    cell.append(amount)
    if (!result) {
        amount.className = 'position-pl__none'
        amount.textContent = 'No price'
        cell.title = 'There is no price for this position, or its result depends on what a later option is worth then.'
        return cell
    }
    amount.textContent = money(result.amount)
    if (result.basis === 'market') {
        amount.className = result.amount > 0 ? 'pl-positive' : result.amount < 0 ? 'pl-negative' : 'pl-neutral'
        cell.title = 'At current prices. Whole trade after fees, closed legs included.'
        return cell
    }
    const note = document.createElement('span')
    note.className = 'position-pl__note'
    note.textContent = 'at expiration'
    cell.append(note)
    cell.title = 'There is no option price, so this is the result if the position expired at the current share price. Whole trade after fees, closed legs included.'
    return cell
}
