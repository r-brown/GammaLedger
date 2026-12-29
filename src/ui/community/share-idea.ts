// Shares an entry of the watchlist as an idea.

import type { WatchlistEntry } from '@types-gl/watchlist'
import { createIdeaItem } from '../../community/idea-item'
import { fitsLink } from '../../community/idea-link'
import { LIMITS, type IdeaView } from '../../community/shared-item'
import { cleanText } from '../../community/text'
import { VIEW_NAMES } from '../../community/wording'
import { el } from '../position-detail/dom'
import { labelled, textArea } from './fields'
import { openShareDialog } from './share-dialog'

interface ShareIdeaContext { watchlist: WatchlistEntry[] }

const VIEWS: IdeaView[] = ['bullish', 'neutral', 'bearish']

function select(options: [value: string, label: string][], value: string): HTMLSelectElement {
    const element = document.createElement('select')
    element.append(...options.map(([key, label]) => new Option(label, key)))
    element.value = value
    return element
}

/** At most `limit` characters, cut between words where there is a space to cut at. */
function beginningOf(text: string, limit: number): string {
    if (text.length <= limit) return text
    const start = cleanText(text, limit), end = text.slice(0, limit).search(/\s\S*$/)
    return end > 0 ? `${start.slice(0, end).trimEnd()}…` : start
}

export function shareIdea(this: ShareIdeaContext, ticker: string): void {
    const entry = this.watchlist.find(candidate => candidate.ticker === ticker)
    if (!entry) return

    const view = labelled('Your view', select([['', 'Choose…'], ...VIEWS.map((key): [string, string] => [key, VIEW_NAMES[key]])], ''))
    view.input.required = true
    // The one choice that is always missing at first.
    view.input.autofocus = true
    const setup = labelled('Intended setup (optional)', document.createElement('input'))
    setup.input.maxLength = LIMITS.setup
    setup.input.placeholder = 'e.g. sell a 30-day put near support'
    const price = labelled('Target price (optional)', document.createElement('input'))
    price.input.type = 'number'
    price.input.min = '0'
    price.input.step = '0.01'
    price.input.value = entry.targetPrice != null ? String(entry.targetPrice) : ''
    const direction = labelled('Waiting for the price to', select([['down', 'drop to it'], ['up', 'rise to it']], entry.targetDirection === 'down' ? 'down' : 'up'))
    const offerDirection = () => { direction.input.disabled = !price.input.value }
    price.input.addEventListener('input', offerDirection)
    offerDirection()
    const thesis = labelled('Thesis', textArea(LIMITS.thesis, 'Why this, and why now?'))
    thesis.input.required = true
    // The notes say why the ticker is watched, which is the thesis. The preview shows them before anything is copied.
    thesis.input.value = beginningOf(cleanText(entry.notes, Infinity), LIMITS.thesis)
    thesis.input.rows = 6
    const noteWarnings = [
        entry.notes.trim() ? 'The thesis starts with your private notes. Check it before you share.' : '',
        entry.notes.trim().length > LIMITS.thesis ? `Your notes are longer than ${LIMITS.thesis} characters, so only their beginning was used.` : ''
    ].filter(Boolean)

    const target = el('div', 'share-writing__pair')
    target.append(price.root, direction.root)
    const writing = el('div', 'share-writing')
    writing.append(view.root, setup.root, target, thesis.root)

    openShareDialog({
        title: `Share idea: ${entry.ticker}`,
        fileName: 'gammaledger-idea.png',
        controls: [writing],
        build: () => createIdeaItem(entry, {
            view: VIEWS.find(key => key === view.input.value) ?? null,
            setup: setup.input.value,
            targetPrice: price.input.value ? Number(price.input.value) : null,
            targetDirection: direction.input.value === 'down' ? 'down' : 'up',
            thesis: thesis.input.value
        }),
        missing: () => 'Choose your view and write a thesis to share this idea.',
        warnings: item => [...noteWarnings, item.kind === 'idea' && !fitsLink(item.ticker)
            ? `Links cannot hold the ticker ${item.ticker}, so this idea is shared without a link.`
            : 'The link in the text holds the idea itself. Anyone who has it can read the idea, and it cannot be recalled.']
    })
}
