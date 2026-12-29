// Shares a trade, or asks for opinions about it.

import { APP_CONFIG } from '@core/config'
import { ShareFieldsSchema, type ShareFields } from '@core/schema'
import { safeLocalStorage } from '@core/storage'
import type { ToastVariant } from '@types-gl/common'
import type { EnrichedTrade } from '@types-gl/trade'
import { LIMITS } from '../../community/shared-item'
import { createTradeItem, DEFAULT_SHARE_FIELDS, hasUnknownResult, type TradeItemContext } from '../../community/trade-item'
import { el } from '../position-detail/dom'
import { checkbox, labelled, textArea, useNoteButton } from './fields'
import { openShareDialog } from './share-dialog'

interface ShareTradeContext extends TradeItemContext {
    trades: EnrichedTrade[]
    showNotification(message: string, type?: ToastVariant): void
}

const FIELD_LABELS: Record<keyof ShareFields, string> = {
    contract: 'Ticker and strategy',
    strikes: 'Strikes and expirations',
    prices: 'Prices per share',
    dates: 'Dates and days held',
    returnPct: 'Return in %',
    profit: 'Profit or loss in $',
    quantity: 'Number of contracts',
    fees: 'Fees'
}
const FIELDS = ShareFieldsSchema.keyof().options

export function loadShareFields(): ShareFields {
    try {
        return ShareFieldsSchema.parse(JSON.parse(safeLocalStorage.getItem(APP_CONFIG.STORAGE.SHARE_FIELDS) ?? 'null'))
    } catch {
        return { ...DEFAULT_SHARE_FIELDS }
    }
}

export function shareTrade(this: ShareTradeContext, shown: unknown): void {
    const id = typeof shown === 'object' && shown !== null && 'id' in shown ? shown.id : undefined
    const trade = this.trades.find(candidate => candidate === shown) ?? this.trades.find(candidate => candidate.id === id)
    if (!trade) {
        this.showNotification('This trade is no longer in the journal.', 'error')
        return
    }

    const fields = loadShareFields()
    const choices = document.createElement('fieldset')
    choices.className = 'share-fields'
    const legend = document.createElement('legend')
    legend.textContent = 'Show'
    const options = el('div', 'share-fields__options')
    choices.append(legend, options)
    options.append(...FIELDS.map(field => {
        const { root, input } = checkbox(FIELD_LABELS[field], fields[field])
        input.addEventListener('change', () => {
            fields[field] = input.checked
            safeLocalStorage.setItem(APP_CONFIG.STORAGE.SHARE_FIELDS, JSON.stringify(fields))
        })
        // Before the preview is drawn again, which listens further out.
        input.addEventListener('input', () => { fields[field] = input.checked })
        return root
    }))

    const ask = checkbox('Ask for opinions', false)
    const words = labelled('Comment (optional)', textArea(LIMITS.comment, 'What did you learn?'))
    ask.input.addEventListener('input', () => {
        const asks = ask.input.checked
        words.name.textContent = asks ? 'Your question' : 'Comment (optional)'
        words.input.placeholder = asks ? 'Roll or take assignment?' : 'What did you learn?'
        words.input.maxLength = asks ? LIMITS.question : LIMITS.comment
        words.input.required = asks
        words.input.value = words.input.value.slice(0, words.input.maxLength)
    })
    const useNote = useNoteButton(trade.notes ?? '', words.input)
    const writing = el('div', 'share-writing')
    writing.append(ask.root, words.root, ...(useNote ? [useNote] : []))

    openShareDialog({
        title: 'Share trade',
        // No ticker: a file name is shared together with the image.
        fileName: 'gammaledger-trade.png',
        controls: [choices, writing],
        build: () => createTradeItem.call(this, trade, fields, ask.input.checked ? { question: words.input.value } : { comment: words.input.value }),
        missing: () => 'Write your question to share this trade.',
        warnings: item => [
            item.kind !== 'idea' && item.profit && !fields.quantity
                ? 'The number of contracts can often be worked out from the profit or loss, together with the prices, the strikes or the return.' : '',
            hasUnknownResult(trade) && (fields.profit || (fields.returnPct && this.isClosedStatus(trade.status)))
                ? 'The result is left out, because the purchase price of some shares is missing. Edit the trade to enter it.' : ''
        ].filter(Boolean)
    })
}
