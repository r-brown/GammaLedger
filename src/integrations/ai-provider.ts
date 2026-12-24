// src/integrations/ai-provider.ts — AI settings that do not depend on the model: the reply length limit,
// the name shown in the chat, and removing what versions with a Gemini option left in the browser.
// Uses the .call(this, …) delegation pattern.

import { z } from 'zod'
import { AI_MAX_TOKENS_STORAGE_KEY, DEFAULT_AI_MAX_TOKENS, RETIRED_GEMINI_STORAGE } from '@core/config'
import { safeLocalStorage } from '@core/storage'
import type { AIStatusVariant } from '@types-gl/integrations'
import type { LLMProvider } from './llm/types.js'

interface AISettingsContext {
    aiProvider: { maxOutputTokens: number }
    updateOpenRouterStatus(message: string, variant?: AIStatusVariant): void
}

const MIN_MAX_TOKENS = 1024

const GeminiKeySchema = z.object({
    payload: z.unknown().optional(),
    apiKey: z.unknown().optional(),
    fallback: z.unknown().optional()
})

function holdsGeminiKey(raw: string | null): boolean {
    if (!raw) return false
    try {
        const parsed = GeminiKeySchema.safeParse(JSON.parse(raw))
        return parsed.success && Boolean(parsed.data.payload || parsed.data.apiKey || parsed.data.fallback)
    } catch {
        return false
    }
}

/** Versions up to 2.13.0 could also use Gemini directly. Returns true when a Gemini key was deleted. */
function removeGeminiSettings(): boolean {
    const { CONFIG, SECRET, PROVIDER_CHOICE, MAX_TOKENS } = RETIRED_GEMINI_STORAGE
    const hadKey = holdsGeminiKey(safeLocalStorage.getItem(CONFIG))
    // The limit applied to every provider, so it moves to its own name.
    const maxTokens = safeLocalStorage.getItem(MAX_TOKENS)
    if (maxTokens !== null && safeLocalStorage.getItem(AI_MAX_TOKENS_STORAGE_KEY) === null) {
        safeLocalStorage.setItem(AI_MAX_TOKENS_STORAGE_KEY, maxTokens)
    }
    for (const key of [CONFIG, SECRET, PROVIDER_CHOICE, MAX_TOKENS]) safeLocalStorage.removeItem(key)
    return hadKey
}

export function loadAISettings(this: AISettingsContext): void {
    if (removeGeminiSettings()) {
        this.updateOpenRouterStatus('GammaLedger now uses OpenRouter only. Your Gemini key was deleted from this browser.', 'neutral')
    }
    const stored = Number.parseInt(safeLocalStorage.getItem(AI_MAX_TOKENS_STORAGE_KEY) ?? '', 10)
    this.aiProvider.maxOutputTokens = stored > 0 ? stored : DEFAULT_AI_MAX_TOKENS
}

function showMaxTokensNote(current: number, message = '', variant: AIStatusVariant = 'neutral'): void {
    const note = document.getElementById('ai-tokens-status')
    if (!note) return
    const base = `Maximum tokens per AI response, including a model's hidden reasoning.${current === DEFAULT_AI_MAX_TOKENS ? '' : ` Currently ${current.toLocaleString()}.`} Default: ${DEFAULT_AI_MAX_TOKENS.toLocaleString()}.`
    note.textContent = message ? `${message} ${base}` : base
    note.classList.toggle('is-success', variant === 'success')
    note.classList.toggle('is-error', variant === 'error')
}

export function initializeAIMaxTokensControls(this: AISettingsContext): void {
    const input = document.querySelector<HTMLInputElement>('#ai-max-tokens')
    if (!input) return
    input.value = String(this.aiProvider.maxOutputTokens)
    showMaxTokensNote(this.aiProvider.maxOutputTokens)

    const save = () => {
        const value = Number.parseInt(input.value, 10)
        if (!(value >= MIN_MAX_TOKENS)) {
            showMaxTokensNote(this.aiProvider.maxOutputTokens, `Enter at least ${MIN_MAX_TOKENS.toLocaleString()} tokens.`, 'error')
            return
        }
        this.aiProvider.maxOutputTokens = value
        safeLocalStorage.setItem(AI_MAX_TOKENS_STORAGE_KEY, String(value))
        showMaxTokensNote(value, 'Saved.', 'success')
    }
    document.getElementById('ai-tokens-save')?.addEventListener('click', (event) => {
        event.preventDefault()
        save()
    })
    input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        save()
    })
    document.getElementById('ai-tokens-reset')?.addEventListener('click', (event) => {
        event.preventDefault()
        this.aiProvider.maxOutputTokens = DEFAULT_AI_MAX_TOKENS
        safeLocalStorage.removeItem(AI_MAX_TOKENS_STORAGE_KEY)
        input.value = String(DEFAULT_AI_MAX_TOKENS)
        showMaxTokensNote(DEFAULT_AI_MAX_TOKENS, 'Reset.')
    })
}

export function getAIChatDisplayName(this: { getActiveLLMProvider(): LLMProvider }): string {
    const provider = this.getActiveLLMProvider()
    return provider.modelLabel(provider.activeModel()) || provider.displayName
}
