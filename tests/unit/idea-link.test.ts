// @vitest-environment jsdom
// An idea travels in a link, and a link can be made by anybody.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { discordText, MESSAGE_LIMIT } from '../../src/community/discord-text'
import { encodeIdea, ideaLink, readIdea } from '../../src/community/idea-link'
import type { SharedIdea } from '../../src/community/shared-item'
import { receiveIdea, showPendingIdea } from '../../src/ui/community/received-idea'
import { takeIdeaFromAddress } from '../../src/ui/addresses'
import { addIdeaToWatchlist } from '../../src/ui/watchlist'

const idea: SharedIdea = {
    kind: 'idea', version: 1, ticker: 'BRK.B', view: 'bullish', setup: 'Sell a 30-day put', target: { price: 25.5, direction: 'down' }, thesis: 'Größer 📈\nand growing'
}
const encode = (data: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(data)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const plain = { v: 1, ticker: 'SOFI', view: 'neutral' }

describe('an idea link', () => {
    it('brings back the same idea, behind the # of the hosted app', () => {
        expect(ideaLink(idea)).toMatch(/^https:\/\/gammaledger\.com\/app\/#\/idea\?d=[\w-]+$/)
        expect(readIdea(encodeIdea(idea))).toEqual({ ok: true, idea })
        const bare: SharedIdea = { kind: 'idea', version: 1, ticker: 'SOFI', view: 'neutral' }
        expect(readIdea(encodeIdea(bare))).toEqual({ ok: true, idea: bare })
    })

    it.each([
        ['nothing', ''], ['no code', '%%%'], ['a part of it', encodeIdea(idea).slice(0, -9)], ['broken characters', btoa('\xff\xfe')],
        ['another value', encode('text')], ['an unknown field', encode({ ...plain, trades: [] })], ['no version', encode({ ticker: 'SOFI', view: 'neutral' })],
        ['a script as ticker', encode({ ...plain, ticker: '<script>' })], ['an unknown view', encode({ ...plain, view: 'moon' })],
        ['a price without a direction', encode({ ...plain, price: 5 })], ['a negative price', encode({ ...plain, price: -5, direction: 'up' })],
        ['a long thesis', encode({ ...plain, thesis: 'x'.repeat(401) })], ['a long setup', encode({ ...plain, setup: 'x'.repeat(81) })],
        ['a huge link', encode({ ...plain, thesis: 'x'.repeat(100_000) })]
    ])('is refused with %s', (_what, encoded) => {
        expect(readIdea(encoded)).toEqual({ ok: false, reason: 'invalid' })
    })

    it('from a newer version is told apart', () => {
        expect(readIdea(encode({ v: 2, anything: true }))).toEqual({ ok: false, reason: 'newer' })
    })

    it('leaves the thesis out when the message would be too long, but the message keeps it', () => {
        const short = discordText(idea)
        expect(short.linkWithoutThesis).toBe(false)
        expect(short.text).toContain(ideaLink(idea))
        const long: SharedIdea = { ...idea, setup: '*'.repeat(80), thesis: '漢'.repeat(400) }
        const { text, linkWithoutThesis } = discordText(long)
        expect(linkWithoutThesis).toBe(true)
        expect(text.length).toBeLessThanOrEqual(MESSAGE_LIMIT)
        expect(text).toContain('漢'.repeat(400))
        const encoded = text.split('?d=')[1]
        expect(readIdea(encoded)).toMatchObject({ ok: true, idea: { setup: '*'.repeat(80) } })
    })
})

describe('the address', () => {
    it('gives the idea away once and is clean afterwards', () => {
        history.replaceState(null, '', '#/idea?d=abc')
        expect(takeIdeaFromAddress('watchlist')).toBe('abc')
        expect(location.hash).toBe('#/watchlist')
        expect(takeIdeaFromAddress('watchlist')).toBeNull()
    })
    it('without an idea in it counts as a damaged link', () => {
        history.replaceState(null, '', '#/idea')
        expect(takeIdeaFromAddress('dashboard')).toBe('')
    })
})

describe('a received idea', () => {
    function createApp(changes: Record<string, unknown> = {}) {
        const app = {
            currentDate: new Date('2026-12-22T18:00:00Z'), currentFileName: 'My journal.json', disclaimer: 'yes' as string | null,
            watchlist: [] as Record<string, unknown>[], showView: vi.fn(), saveToStorage: vi.fn(), markUnsavedChanges: vi.fn(), showNotification: vi.fn(),
            newDatabase: vi.fn(() => { app.currentFileName = 'Unsaved Database' }),
            getDisclaimerAcceptance: () => app.disclaimer,
            showPendingIdea: () => showPendingIdea.call(app as never),
            addIdeaToWatchlist: (shared: SharedIdea) => addIdeaToWatchlist.call(app as never, shared),
            receive: (encoded: string | null) => receiveIdea.call(app as never, encoded),
            ...changes
        }
        return app
    }
    const card = () => document.querySelector<HTMLDialogElement>('dialog.received-idea')
    const press = (name: string) => [...card()!.querySelectorAll('button')].find(button => button.textContent === name)!.click()

    beforeEach(() => {
        document.body.innerHTML = ''
        HTMLDialogElement.prototype.showModal = function () { this.open = true }
        HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')) }
    })

    it('is saved only after a click', () => {
        const app = createApp()
        app.receive(encodeIdea(idea))
        expect(card()!.textContent).toContain('BRK.B · Bullish')
        expect(app.watchlist).toEqual([])
        press('Add to watchlist')
        expect(card()).toBeNull()
        expect(app.saveToStorage).toHaveBeenCalledBefore(app.markUnsavedChanges)
        expect(app.watchlist).toEqual([{
            ticker: 'BRK.B', rating: null, addedDate: '2026-12-22', targetPrice: 25.5, targetDirection: 'down',
            notes: 'Shared idea, 22 Dec 2026\nBRK.B · Bullish\nSetup: Sell a 30-day put\nTarget price: drops to $25.50\nGrößer 📈\nand growing'
        }])
    })

    it('changes nothing when dismissed', () => {
        const app = createApp()
        app.receive(encodeIdea(idea))
        press('Dismiss')
        expect(card()).toBeNull()
        expect(app.saveToStorage).not.toHaveBeenCalled()
    })

    it('goes below the notes, keeps the own target price and rating, and is added once', () => {
        const app = createApp({ watchlist: [{ ticker: 'BRK.B', rating: 4, notes: 'Mine', targetPrice: 30, targetDirection: 'up', addedDate: '2026-01-01' }] })
        app.addIdeaToWatchlist(idea)
        app.addIdeaToWatchlist(idea)
        expect(app.watchlist).toHaveLength(1)
        const [entry] = app.watchlist
        expect(entry).toMatchObject({ rating: 4, targetPrice: 30, targetDirection: 'up', addedDate: '2026-01-01' })
        expect(entry.notes).toMatch(/^Mine\n\nShared idea/)
        expect(String(entry.notes).match(/and growing/g)).toHaveLength(1)
        expect(app.saveToStorage).toHaveBeenCalledTimes(1)
    })

    it('waits for the disclaimer', () => {
        const app = createApp({ disclaimer: null })
        app.receive(encodeIdea(idea))
        expect(card()).toBeNull()
        app.disclaimer = 'yes'
        app.showPendingIdea()
        expect(card()).not.toBeNull()
    })

    it('asks for an own journal first when sample data is loaded', () => {
        const app = createApp({ currentFileName: 'Sample Database (Built-in)' })
        app.receive(encodeIdea(idea))
        expect(card()!.textContent).not.toContain('Add to watchlist')
        press('Start my own journal')
        expect(app.newDatabase).toHaveBeenCalled()
        press('Add to watchlist')
        expect(app.watchlist).toHaveLength(1)
    })

    it('is shown as plain text', () => {
        const app = createApp()
        app.receive(encode({ ...plain, thesis: '<img src=x onerror=alert(1)>', setup: '<b>x</b>' }))
        expect(card()!.querySelector('img, b')).toBeNull()
        expect(card()!.textContent).toContain('<img src=x onerror=alert(1)>')
    })

    it('that cannot be read only leaves a message', () => {
        const app = createApp()
        app.receive('damaged')
        app.receive(encode({ v: 9 }))
        app.receive(null)
        expect(card()).toBeNull()
        expect(app.showNotification.mock.calls.map(([text]) => text)).toEqual([expect.stringContaining('damaged'), expect.stringContaining('newer version')])
    })
})
