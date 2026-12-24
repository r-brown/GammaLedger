// @vitest-environment jsdom
// AI settings: what an upgrade leaves of Gemini, whose consent counts, and the reply length limit.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { consentSatisfies } from '../../src/core/consent'
import * as aiProvider from '../../src/integrations/ai-provider'
import { getAICoachConsent } from '../../src/ui/modals/ai-coach-consent'
import type { TestContext } from './helpers/context'

const visit = (): TestContext => ({ ...aiProvider, aiProvider: { maxOutputTokens: 0 }, updateOpenRouterStatus: vi.fn() })
const load = () => { const app = visit(); app.loadAISettings(); return app }
const geminiKeys = () => Object.keys({ ...localStorage }).filter(key => /gemini|AIProvider/i.test(key))

afterEach(() => { localStorage.clear(); document.body.innerHTML = '' })

describe('the first visit after an upgrade from 2.13.0', () => {
    it('deletes the Gemini key, what unlocks it and the provider choice, and says so once', () => {
        localStorage.setItem('GammaLedgerGeminiConfig', JSON.stringify({ model: 'gemini-3.5-flash', enc: true, payload: { iv: 'a', ct: 'b' }, fallback: btoa('made-up-key') }))
        localStorage.setItem('GammaLedgerGeminiSecret', 'made-up-secret')
        localStorage.setItem('GammaLedgerAIProvider', JSON.stringify({ version: 1, active: 'gemini' }))
        localStorage.setItem('GammaLedgerOpenRouterConfig', 'kept')

        expect(load().updateOpenRouterStatus).toHaveBeenCalledWith(expect.stringContaining('Gemini key was deleted'), 'neutral')
        expect(geminiKeys()).toEqual([])
        expect(localStorage.getItem('GammaLedgerOpenRouterConfig')).toBe('kept')
        expect(load().updateOpenRouterStatus).not.toHaveBeenCalled()
    })

    it('says nothing about a key to someone who never saved one', () => {
        localStorage.setItem('GammaLedgerGeminiConfig', JSON.stringify({ model: 'gemini-3.5-flash' }))
        localStorage.setItem('GammaLedgerAIProvider', JSON.stringify({ version: 1, active: 'openrouter' }))
        expect(load().updateOpenRouterStatus).not.toHaveBeenCalled()
        expect(geminiKeys()).toEqual([])
    })

    it('deletes settings that cannot be read', () => {
        localStorage.setItem('GammaLedgerGeminiConfig', 'not json')
        load()
        expect(geminiKeys()).toEqual([])
    })

    it('keeps the reply length limit, which always applied to OpenRouter too', () => {
        localStorage.setItem('GammaLedgerGeminiMaxTokens', '8192')
        expect(load().aiProvider.maxOutputTokens).toBe(8192)
        expect(geminiKeys()).toEqual([])
        expect(load().aiProvider.maxOutputTokens).toBe(8192)
    })
})

describe('consent to send data', () => {
    const at = '2026-09-25T10:00:00.000Z'
    const consentAfter = (stored: string) => { localStorage.setItem('GammaLedgerAICoachConsentAt', stored); return getAICoachConsent() }

    it.each([
        ['given for Gemini', JSON.stringify({ at, provider: 'gemini', version: 2 })],
        ['given before there was a choice of provider', at],
        ['that cannot be read', '{']
    ])('is asked for again when it was %s', (_, stored) => {
        expect(consentSatisfies(consentAfter(stored))).toBe(false)
    })

    it('stays valid when it was given for OpenRouter, for what it named', () => {
        const first = consentAfter(JSON.stringify({ at, provider: 'openrouter' }))
        expect(consentSatisfies(first)).toBe(true)
        expect(consentSatisfies(first, { minVersion: 2 })).toBe(false)
        expect(consentSatisfies(consentAfter(JSON.stringify({ at, provider: 'openrouter', version: 2 })), { minVersion: 2 })).toBe(true)
    })
})

describe('the reply length limit', () => {
    const open = () => {
        document.body.innerHTML = '<input id="ai-max-tokens"><button id="ai-tokens-save"></button><button id="ai-tokens-reset"></button><p id="ai-tokens-status"></p>'
        const app = load()
        app.initializeAIMaxTokensControls()
        const input = document.querySelector<HTMLInputElement>('#ai-max-tokens')!
        const status = document.querySelector('#ai-tokens-status')!
        const click = (id: string) => document.querySelector<HTMLButtonElement>(id)!.click()
        return { app, input, status, click }
    }

    it('starts at 65,536, is kept once saved, and can be reset', () => {
        const { app, input, status, click } = open()
        expect(input.value).toBe('65536')
        input.value = '4096'
        click('#ai-tokens-save')
        expect(app.aiProvider.maxOutputTokens).toBe(4096)
        expect(status.textContent).toContain('4,096')
        expect(load().aiProvider.maxOutputTokens).toBe(4096)
        click('#ai-tokens-reset')
        expect(input.value).toBe('65536')
        expect(load().aiProvider.maxOutputTokens).toBe(65536)
    })

    it('refuses a limit too short for an answer', () => {
        const { app, input, status, click } = open()
        input.value = '100'
        click('#ai-tokens-save')
        expect(app.aiProvider.maxOutputTokens).toBe(65536)
        expect(status.classList.contains('is-error')).toBe(true)
    })
})
