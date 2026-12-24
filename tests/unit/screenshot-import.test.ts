// @vitest-environment jsdom
// Reading a broker screenshot with AI: which pictures are sent, and how the answer fills the review table.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as screenshots from '../../src/ai/screenshot-import'
import { buildDraftLegExtractionPrompt } from '../../src/ai/draft-leg-extraction'
import { escapeHTML } from '../../src/utils/dom'
import type { TestContext } from './helpers/context'

const page = (): TestContext => ({
    ...screenshots, escapeHTML, aiDraftImport: null, aiChatPendingRequest: false,
    hasAICoachConsent: () => true, toggleAIChat: vi.fn(), appendAIChatMessage: vi.fn(), showNotification: vi.fn()
})

beforeEach(() => { document.body.innerHTML = '<div id="ai-draft-import"></div>' })
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); document.body.innerHTML = '' })

describe('a picture the browser cannot open', () => {
    beforeEach(() => vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('unsupported'))))
    const attach = async (type: string) => {
        const app = page()
        await app.handleAIChatImageFile(new File(['made-up'], 'trades', { type }))
        return app.aiDraftImport
    }

    it.each(['image/heic', 'image/heif'])('is refused when OpenRouter does not take it either (%s)', async (type) => {
        expect(await attach(type)).toMatchObject({ status: 'error', image: null, error: expect.stringContaining('PNG or JPEG') })
    })

    it('is sent as it is when OpenRouter takes it', async () => {
        expect(await attach('image/webp')).toMatchObject({ status: 'ready', image: { mimeType: 'image/webp' } })
    })
})

describe('the review table', () => {
    const shown = (row: Record<string, unknown>) => {
        const app = page()
        app.aiDraftImport = { status: 'review', fileName: 'x', image: { dataUrl: '' }, error: null, extraction: { broker: null, warnings: [], detectedRows: [row] } }
        app.renderAIDraftImport()
        return (field: string) => document.querySelector<HTMLInputElement>(`[data-draft-field="${field}"]`)!.value
    }

    it.each([
        ['1,234.50', '1234.5'], ['1.234,50', '1234.5'], ['2,35', '2.35'], ['1,234', '1234'], ['$2.35', '2.35'], [2.35, '2.35'], ['n/a', '']
    ])('reads the price %s as %s', (price, expected) => {
        expect(shown({ price })('premium')).toBe(expected)
    })

    it.each(['America/New_York', 'Europe/Berlin'])('keeps the day of a date in another form (%s)', (zone) => {
        vi.stubEnv('TZ', zone)
        expect(shown({ expiration: '06/19/2026' })('expirationDate')).toBe('2026-06-19')
        expect(shown({ expiration: '2026-06-19T00:00:00Z' })('expirationDate')).toBe('2026-06-19')
    })

    it('leaves a missing trade date empty and says so', () => {
        expect(shown({ tradeDate: null })('executionDate')).toBe('')
        expect(document.querySelector('.ai-draft-import__row-warning')!.textContent).toContain('Trade date missing')
    })
})

it('the prompt never has the model fill in a trade date that is not in the picture', () => {
    const prompt = buildDraftLegExtractionPrompt('{}')
    expect(prompt).not.toContain('use currentDate as tradeDate')
    expect(prompt).toContain('set tradeDate to null')
})
