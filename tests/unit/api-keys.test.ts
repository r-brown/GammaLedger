// @vitest-environment jsdom
// What the browser keeps of an API key: only the encrypted form, and nothing once the key is cleared.
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_OPENROUTER_MODEL, FINNHUB_SECRET_STORAGE_KEY, FINNHUB_STORAGE_KEY, OPENROUTER_SECRET_STORAGE_KEY, OPENROUTER_STORAGE_KEY } from '@core/config'
import { safeLocalStorage } from '@core/storage'
import * as openRouter from '../../src/integrations/openrouter'
import * as finnhub from '../../src/integrations/finnhub/settings'
import { decryptString, encryptString } from '../../src/utils/crypto'
import type { TestContext } from './helpers/context'

const KEY = 'made-up-key-123'

/** The settings page of one visit. A new one is a new visit: it knows only what the browser kept. */
function visit(cryptoApi: unknown = webcrypto): TestContext {
    return {
        ...openRouter, ...finnhub, safeLocalStorage, encryptString, decryptString,
        getCrypto: () => cryptoApi,
        openRouter: { apiKey: '', model: DEFAULT_OPENROUTER_MODEL, fallbackModels: [], dataCollection: 'deny', jevModel: null, encryptionKey: null, elements: {}, pendingStatus: null, models: [] },
        finnhub: { apiKey: '', encryptionKey: null, elements: {}, cache: new Map(), outstandingRequests: new Map(), maxRequestsPerMinute: 60 },
        initializeAIChat: vi.fn(), updateAIChatHeader: vi.fn(), renderAIChatMessages: vi.fn()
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

describe('the OpenRouter key', () => {
    const FORM = '<div id="openrouter-controls"><input id="openrouter-api-key"><button id="openrouter-save"></button><button id="openrouter-clear"></button></div>'
    const load = async (app = visit()) => { await app.loadOpenRouterConfigFromStorage(); return app }
    const press = (button: string, key: string) => {
        document.querySelector<HTMLInputElement>('#openrouter-api-key')!.value = key
        document.querySelector<HTMLButtonElement>(button)!.click()
    }
    async function saveKey(app = visit()) {
        document.body.innerHTML = FORM
        app.initializeOpenRouterControls()
        press('#openrouter-save', KEY)
        await vi.waitFor(() => expect(app.initializeAIChat).toHaveBeenCalled())
    }

    it('is kept in encrypted form only, and is there on the next visit', async () => {
        await saveKey()
        expect(readable()).toBe(false)
        expect((await load()).openRouter.apiKey).toBe(KEY)
    })

    it('is not lost in a browser that cannot encrypt', async () => {
        await saveKey(visit(null))
        expect((await load(visit(null))).openRouter.apiKey).toBe(KEY)
    })

    it.each(['#openrouter-clear', '#openrouter-save'])('is gone for good once it is cleared (%s)', async (button) => {
        await saveKey()
        const app = await load()
        app.initializeOpenRouterControls()
        press(button, '')
        expect(localStorage.getItem(OPENROUTER_SECRET_STORAGE_KEY)).toBeNull()
        expect(stored(OPENROUTER_STORAGE_KEY)).not.toHaveProperty('payload')
        expect((await load()).openRouter.apiKey).toBe('')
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
