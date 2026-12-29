// @vitest-environment jsdom
// The window that shares a watchlist entry, and the button that opens it.
import { beforeEach, expect, it, vi } from 'vitest'
import { createShareButton } from '../../src/ui/community/share-button'
import { shareIdea } from '../../src/ui/community/share-idea'

function open(notes: string) {
    document.body.innerHTML = ''
    const watchlist = [{ ticker: 'SOFI', rating: null, notes, addedDate: '2026-12-01' }]
    shareIdea.call({ watchlist, showNotification: vi.fn() }, 'SOFI')
    const dialog = document.querySelector('dialog')!
    const view = dialog.querySelector('select')!
    const choose = () => { view.value = 'bullish'; view.dispatchEvent(new Event('input', { bubbles: true })) }
    return { choose, dialog, thesis: dialog.querySelector('textarea')!, watchlist }
}

beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    const canvas = new Proxy({}, { get: (_target, name) => name === 'measureText' ? () => ({ width: 1 }) : () => {}, set: () => true })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas as never)
})

it('the thesis starts with the notes, and the window says that they were private', () => {
    const { choose, dialog, thesis, watchlist } = open(' Deposits keep growing\n')
    expect(thesis.value).toBe('Deposits keep growing')
    expect(dialog.querySelector('.share-item__text')).toBeNull()
    choose()
    expect(dialog.querySelector('.share-item__text')!.textContent).toContain('> Deposits keep growing')
    expect(dialog.querySelector('.share-item__notes')!.textContent).toContain('private notes')
    thesis.value = 'Something else'
    thesis.dispatchEvent(new Event('input', { bubbles: true }))
    expect(dialog.querySelector('.share-item__text')!.textContent).not.toContain('Deposits')
    expect(watchlist[0].notes).toBe(' Deposits keep growing\n')
})

it('notes that are too long are cut, and the window says so', () => {
    const { choose, dialog, thesis } = open('x'.repeat(401))
    choose()
    expect(thesis.value).toHaveLength(400)
    expect(dialog.querySelector('.share-item__notes')!.textContent).toContain('longer than 400 characters')
})

it('notes that are too long are cut between words', () => {
    // 50 × 7 letters and the 49 spaces between them are 399 characters; "…" makes 400.
    expect(open('growing '.repeat(66)).thesis.value).toBe(`${'growing '.repeat(50).trim()}…`)
    // 44 × 8 letters and 43 spaces are 395; the next word would be cut in the middle.
    expect(open('dividend '.repeat(66)).thesis.value).toBe(`${'dividend '.repeat(44).trim()}…`)
})

it('a direction can be chosen only for a target price', () => {
    const { dialog } = open('Why')
    const price = dialog.querySelector<HTMLInputElement>('input[type="number"]')!, direction = dialog.querySelectorAll('select')[1]
    expect(direction.disabled).toBe(true)
    price.value = '25'
    price.dispatchEvent(new Event('input', { bubbles: true }))
    expect(direction.disabled).toBe(false)
})

it('without notes the thesis is empty and must be written', () => {
    const { choose, dialog, thesis } = open('')
    choose()
    expect(thesis.value).toBe('')
    expect(dialog.querySelector('.share-item__text')).toBeNull()
})

it('a share button has an icon, and its name for screen readers says what is shared', () => {
    const button = createShareButton('Share this SOFI trade', () => {})
    expect(button.textContent).toBe('Share')
    expect(button.getAttribute('aria-label')).toBe('Share this SOFI trade')
    expect(button.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
})
