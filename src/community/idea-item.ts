// Turns a watchlist entry and what the user wrote about it into an item.

import type { WatchlistEntry } from '@types-gl/watchlist'
import { ITEM_VERSION, LIMITS, type IdeaView, type SharedIdea } from './shared-item'
import { cleanLine, cleanText } from './text'

export interface IdeaForm {
    view: IdeaView | null
    setup: string
    targetPrice: number | null
    targetDirection: 'up' | 'down'
    thesis: string
}

/** Null without a view or a thesis: a bare ticker starts no conversation. */
export function createIdeaItem(entry: Pick<WatchlistEntry, 'ticker'>, form: IdeaForm): SharedIdea | null {
    const thesis = cleanText(form.thesis, LIMITS.thesis), setup = cleanLine(form.setup, LIMITS.setup)
    if (!form.view || !thesis) return null
    return {
        kind: 'idea',
        version: ITEM_VERSION,
        ticker: cleanLine(entry.ticker, LIMITS.ticker).toUpperCase(),
        view: form.view,
        ...(setup ? { setup } : {}),
        ...(form.targetPrice !== null && Number.isFinite(form.targetPrice) && form.targetPrice > 0
            ? { target: { price: form.targetPrice, direction: form.targetDirection } } : {}),
        thesis
    }
}
