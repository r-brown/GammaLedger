// An idea that came with a link: shown first, saved only when the user says so.

import { SAMPLE_DATABASE_NAME } from '@core/config'
import type { ToastVariant } from '@types-gl/common'
import { readIdea } from '../../community/idea-link'
import type { SharedIdea } from '../../community/shared-item'
import { NOTICE, wordingOf } from '../../community/wording'
import { el } from '../position-detail/dom'
import { button, createDialog, paragraph } from './share-dialog'

export interface ReceivedIdeaContext {
    /** Waits until the disclaimer is accepted. */
    pendingIdea?: SharedIdea | null
    currentFileName: string
    addIdeaToWatchlist(idea: SharedIdea): void
    getDisclaimerAcceptance(): string | null
    newDatabase(): void
    showNotification(message: string, type?: ToastVariant): void
    showPendingIdea(): void
}

/** Shows the idea of an address. `encoded` is null when the address held none. */
export function receiveIdea(this: ReceivedIdeaContext, encoded: string | null): void {
    if (encoded === null) return
    const read = readIdea(encoded)
    if (!read.ok) {
        this.showNotification(read.reason === 'newer'
            ? 'This idea was made with a newer version of GammaLedger. Reload the page or update your copy to open it.'
            : 'This idea link is damaged or incomplete. Nothing was changed.', 'error')
        return
    }
    this.pendingIdea = read.idea
    this.showPendingIdea()
}

export function showPendingIdea(this: ReceivedIdeaContext): void {
    const idea = this.pendingIdea
    if (!idea || !this.getDisclaimerAcceptance()) return
    this.pendingIdea = null
    document.querySelector<HTMLDialogElement>('dialog.received-idea')?.close()

    const { dialog, body, footer } = createDialog('An idea was shared with you', 'received-idea')
    // Plain text only: a stranger wrote it.
    const { title, facts, said } = wordingOf(idea)
    body.append(paragraph(title, 'received-idea__name'))
    if (facts.length) {
        const list = el('div', 'received-idea__facts')
        list.append(...facts.map(({ label, value }) => {
            const line = paragraph('')
            const name = el('span', 'received-idea__label')
            name.textContent = `${label}: `
            line.append(name, value)
            return line
        }))
        body.append(list)
    }
    body.append(said ? paragraph(said.text, 'received-idea__thesis') : paragraph('The thesis did not fit into the link. Read it in the message the link came with.'))
    body.append(paragraph(NOTICE, 'share-item__label'))

    const actions = el('div', 'community-dialog__actions')
    if (this.currentFileName === SAMPLE_DATABASE_NAME) {
        body.append(paragraph('You are looking at sample data. Start your own journal first, then add this idea to your watchlist.'))
        actions.append(button('Start my own journal', () => {
            this.newDatabase()
            // The user may have declined to replace the sample.
            if (this.currentFileName === SAMPLE_DATABASE_NAME) return
            dialog.close()
            this.pendingIdea = idea
            this.showPendingIdea()
        }, 'btn btn--primary'))
    } else {
        actions.append(button('Add to watchlist', () => {
            dialog.close()
            this.addIdeaToWatchlist(idea)
        }, 'btn btn--primary'))
    }
    actions.append(button('Dismiss', () => dialog.close()))
    footer.append(actions)
    document.body.append(dialog)
    dialog.showModal()
}
