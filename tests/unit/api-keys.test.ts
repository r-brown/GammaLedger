// @vitest-environment jsdom
// What the browser keeps of an API key: only the encrypted form, and nothing once the key is cleared.
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_GEMINI_MODEL, FINNHUB_SECRET_STORAGE_KEY, FINNHUB_STORAGE_KEY, GEMINI_SECRET_STORAGE_KEY, GEMINI_STORAGE_KEY } from '@core/config'
import { safeLocalStorage } from '@core/storage'
import * as gemini from '../../src/integrations/gemini'
import * as finnhub from '../../src/integrations/finnhub/settings'
import { decryptString, encryptString } from '../../src/utils/crypto'
import type { TestContext } from './helpers/context'

const KEY = 'made-up-key-123'

/** The settings page of one visit. A new one is a new visit: it knows only what the browser kept. */
function visit(cryptoApi: unknown = webcrypto): TestContext {
    return {
        ...gemini, ...finnhub, safeLocalStorage, encryptString, decryptString,
        getCrypto: () => cryptoApi,
        gemini: { apiKey: '', model: DEFAULT_GEMINI_MODEL, encryptionKey: null, elements: {}, pendingStatus: null },
        finnhub: { apiKey: '', encryptionKey: null, elements: {}, cache: new Map(), outstandingRequests: new Map(), maxRequestsPerMinute: 60 },
        aiProvider: { maxOutputTokens: 4096 },
        initializeAIChat: vi.fn(), updateAIChatHeader: vi.fn(), renderAIChatMessages: vi.fn(), initializeGeminiMaxTokensControls: vi.fn()
    }
}
const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null')
/** Everything the browser keeps, as someone reading its storage would see it. */
const readable = () => {
    const all = Object.values({ ...localStorage }).join('\n')
    return all.includes(KEY) || all.includes(btoa(KEY))
}

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); document.body.innerHTML = '' })

describe('the Gemini key', () => {
    async function saveKey() {
        const app = visit()
        app.gemini.apiKey = KEY
        expect(await app.encryptAndStoreGeminiApiKey()).toBe(true)
    }
    const load = async (app = visit()) => { await app.loadGeminiConfigFromStorage(); return app }

    it('is kept in encrypted form only, and is there on the next visit', async () => {
        await saveKey()
        expect(readable()).toBe(false)
        expect((await load()).gemini.apiKey).toBe(KEY)
    })

    it('loses the readable copy that earlier versions kept beside it', async () => {
        await saveKey()
        localStorage.setItem(GEMINI_STORAGE_KEY, JSON.stringify({ ...stored(GEMINI_STORAGE_KEY), fallback: btoa(KEY) }))
        expect((await load()).gemini.apiKey).toBe(KEY)
        expect(readable()).toBe(false)
        expect((await load()).gemini.apiKey).toBe(KEY)
    })

    it('is encrypted again when only the readable copy still works', async () => {
        await saveKey()
        localStorage.setItem(GEMINI_STORAGE_KEY, JSON.stringify({ ...stored(GEMINI_STORAGE_KEY), fallback: btoa(KEY) }))
        localStorage.removeItem(GEMINI_SECRET_STORAGE_KEY)
        const app = await load()
        expect(app.gemini).toMatchObject({ apiKey: KEY, pendingStatus: null })
        expect(readable()).toBe(false)
        expect((await load()).gemini.apiKey).toBe(KEY)
    })

    it('is encrypted on the next visit when it was once stored as plain text', async () => {
        localStorage.setItem(GEMINI_STORAGE_KEY, JSON.stringify({ model: DEFAULT_GEMINI_MODEL, apiKey: KEY }))
        expect((await load()).gemini.apiKey).toBe(KEY)
        expect(readable()).toBe(false)
        expect((await load()).gemini.apiKey).toBe(KEY)
    })

    it('is not lost in a browser that cannot encrypt', async () => {
        localStorage.setItem(GEMINI_STORAGE_KEY, JSON.stringify({ model: DEFAULT_GEMINI_MODEL, apiKey: KEY }))
        expect((await load(visit(null))).gemini.apiKey).toBe(KEY)
        expect((await load(visit(null))).gemini.apiKey).toBe(KEY)
    })

    it.each(['encrypted', 'plain'])('is gone for good once it is cleared (%s)', async (form) => {
        if (form === 'encrypted') await saveKey()
        else localStorage.setItem(GEMINI_STORAGE_KEY, JSON.stringify({ model: DEFAULT_GEMINI_MODEL, apiKey: KEY }))
        document.body.innerHTML = '<div id="gemini-controls"><input id="gemini-api-key"><button id="gemini-save"></button></div>'
        const app = await load()
        app.initializeGeminiControls()
        document.querySelector<HTMLInputElement>('#gemini-api-key')!.value = ''
        document.querySelector<HTMLButtonElement>('#gemini-save')!.click()
        await vi.waitFor(() => expect(app.initializeAIChat).toHaveBeenCalled())
        expect(stored(GEMINI_STORAGE_KEY)).toEqual({ model: DEFAULT_GEMINI_MODEL })
        expect((await load()).gemini.apiKey).toBe('')
    })
})

describe('the Finnhub key', () => {
    it('is encrypted on the next visit when it was once stored as plain text', async () => {
        localStorage.setItem(FINNHUB_STORAGE_KEY, JSON.stringify({ apiKey: KEY }))
        for (let i = 0; i < 2; i++) {
            const app = visit()
            await app.loadFinnhubConfigFromStorage()
            expect(app.finnhub.apiKey).toBe(KEY)
            expect(readable()).toBe(false)
        }
        expect(localStorage.getItem(FINNHUB_SECRET_STORAGE_KEY)).toBeTruthy()
    })

    it('is not lost in a browser that cannot encrypt', async () => {
        localStorage.setItem(FINNHUB_STORAGE_KEY, JSON.stringify({ apiKey: KEY }))
        const app = visit(null)
        await app.loadFinnhubConfigFromStorage()
        expect(app.finnhub.apiKey).toBe(KEY)
        expect(stored(FINNHUB_STORAGE_KEY)).toEqual({ apiKey: KEY })
    })
})
