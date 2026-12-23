// src/integrations/gemini.ts — Wave 5: Gemini API settings & UI controls.
// The agent class itself lives in src/ai/insights-agent.ts; transport in src/integrations/llm/gemini.ts.
// Uses the .call(this, …) delegation pattern so all this.* refs work.

import {
    GEMINI_MODELS,
    GEMINI_ALLOWED_MODELS,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_GEMINI_MAX_TOKENS,
    GEMINI_STORAGE_KEY,
    GEMINI_SECRET_STORAGE_KEY,
    GEMINI_MAX_TOKENS_STORAGE_KEY
} from '@core/config'
import { loadOrCreateAesKey } from '@utils/crypto'
import type { SafeLocalStorage } from '@core/storage'
import type { EncryptedPayload } from '@utils/crypto'
import type { AIStatusVariant, GeminiState } from '@types-gl/integrations'


interface GeminiSettingsContext {
    gemini: GeminiState
    aiProvider: { maxOutputTokens: number }
    safeLocalStorage: SafeLocalStorage
    getCrypto(): Crypto | null
    encryptString(plainText: string, cryptoApi: Crypto, key: CryptoKey): Promise<EncryptedPayload>
    decryptString(payload: EncryptedPayload, cryptoApi: Crypto, key: CryptoKey): Promise<string>

    setGeminiApiKey(value: string, options?: { persist?: boolean; updateUI?: boolean }): void
    setGeminiModel(value: string): void
    ensureGeminiEncryptionKey(cryptoApi: Crypto | null): Promise<CryptoKey | null>
    removeGeminiEncryptionKey(): void
    encryptAndStoreGeminiApiKey(cryptoApi: Crypto | null): Promise<boolean>
    saveGeminiConfigToStorage(options?: GeminiSaveOptions): void
    saveGeminiMaxTokensToStorage(): void
    removeGeminiMaxTokensFromStorage(): void

    initializeGeminiMaxTokensControls(): void
    syncGeminiControlsFromState(options?: { preserveStatus?: boolean }): void
    updateGeminiStatus(message: string, variant?: AIStatusVariant, autoClearMs?: number): void
    updateGeminiTokensStatus(element: HTMLElement | null, message?: string | null, variant?: AIStatusVariant): void
    flushPendingGeminiStatus(): void

    initializeAIChat(): void
    updateAIChatHeader(): void
    renderAIChatMessages(): void
}

interface GeminiSaveOptions {
    includeApiKey?: boolean
    encryptedPayload?: EncryptedPayload | null
}

export function initializeGeminiControls(this: GeminiSettingsContext) {
    const container = document.getElementById('gemini-controls');
    if (!container) {
        return;
    }

    const keyInput = document.getElementById('gemini-api-key') as HTMLInputElement | null;
    const modelSelect = document.getElementById('gemini-model') as HTMLSelectElement | null;
    const saveButton = document.getElementById('gemini-save');
    const clearButton = document.getElementById('gemini-clear');
    const status = document.getElementById('gemini-status');

    this.gemini.elements = {
        container,
        keyInput,
        modelSelect,
        saveButton,
        clearButton,
        status
    };

    if (!GEMINI_ALLOWED_MODELS.includes(this.gemini.model)) {
        this.gemini.model = DEFAULT_GEMINI_MODEL;
    }

    if (modelSelect) {
        if (modelSelect.options.length === 0) {
            GEMINI_MODELS.forEach(({ id, label }) => {
                const option = document.createElement('option');
                option.value = id;
                option.textContent = label;
                modelSelect.appendChild(option);
            });
        }

        // Set initial value from current state
        const currentModel = GEMINI_ALLOWED_MODELS.includes(this.gemini.model)
            ? this.gemini.model
            : DEFAULT_GEMINI_MODEL;
        
        modelSelect.value = currentModel;
        
        // Ensure state matches dropdown
        if (this.gemini.model !== currentModel) {
            this.setGeminiModel(currentModel);
        }

        // Add change event listener
        modelSelect.addEventListener('change', (event) => {
            const selectedModel = (event.target as HTMLSelectElement).value;
            this.setGeminiModel(selectedModel);
            this.saveGeminiConfigToStorage();
        });
    }

    // Sync controls after dropdown is fully set up
    this.syncGeminiControlsFromState({ preserveStatus: Boolean(this.gemini.pendingStatus) });

    const commit = async () => {
        const value = (keyInput?.value || '').trim();
        this.setGeminiApiKey(value, { persist: false, updateUI: false });
        const sanitizedValue = this.gemini.apiKey;

        const cryptoApi = this.getCrypto();

        if (!value) {
            this.removeGeminiEncryptionKey();
            this.safeLocalStorage.removeItem(GEMINI_STORAGE_KEY);
            this.saveGeminiConfigToStorage();
            if (keyInput) {
                keyInput.value = '';
            }
            this.updateGeminiStatus('API key cleared. Connect your Gemini key via Settings to get tailored analysis.', 'neutral', 6000);
            this.initializeAIChat();
            this.updateAIChatHeader();
            return;
        }

        if (!cryptoApi?.subtle) {
            this.saveGeminiConfigToStorage({ includeApiKey: true });
            this.updateGeminiStatus('Gemini API key saved (unencrypted — Web Crypto unavailable).', 'success', 6000);
            if (keyInput) {
                keyInput.value = sanitizedValue;
            }
            this.initializeAIChat();
            this.updateAIChatHeader();
            return;
        }

        const encrypted = await this.encryptAndStoreGeminiApiKey(cryptoApi);
        if (encrypted) {
            this.updateGeminiStatus('Gemini API key saved securely.', 'success', 5000);
        } else {
            this.saveGeminiConfigToStorage({ includeApiKey: true });
            this.updateGeminiStatus('Gemini API key saved (unencrypted fallback).', 'neutral', 6000);
        }

        if (keyInput) {
            keyInput.value = sanitizedValue;
        }

        this.initializeAIChat();
        this.updateAIChatHeader();
    };

    saveButton?.addEventListener('click', async (event) => {
        event.preventDefault();
        await commit();
    });

    keyInput?.addEventListener('keydown', async (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            await commit();
        }
    });

    clearButton?.addEventListener('click', (event) => {
        event.preventDefault();
        if (keyInput) {
            keyInput.value = '';
        }
        this.setGeminiApiKey('', { persist: false, updateUI: false });
        this.removeGeminiEncryptionKey();
        this.safeLocalStorage.removeItem(GEMINI_STORAGE_KEY);
        this.saveGeminiConfigToStorage();
        this.updateGeminiStatus('API key cleared. Connect your Gemini key via Settings to get tailored analysis.', 'neutral', 6000);
        this.initializeAIChat();
        this.updateAIChatHeader();
    });

    // Max tokens controls
    this.initializeGeminiMaxTokensControls();

    this.updateAIChatHeader();
    this.flushPendingGeminiStatus();
}

export function initializeGeminiMaxTokensControls(this: GeminiSettingsContext) {
    const maxTokensInput = document.getElementById('gemini-max-tokens') as HTMLInputElement | null;
    const tokensSaveButton = document.getElementById('gemini-tokens-save');
    const tokensResetButton = document.getElementById('gemini-tokens-reset');
    const tokensStatus = document.getElementById('gemini-tokens-status');

    // Initialize input with current value
    if (maxTokensInput) {
        maxTokensInput.value = String(this.aiProvider.maxOutputTokens);
    }

    // Update status display
    this.updateGeminiTokensStatus(tokensStatus);

    // Save button handler
    tokensSaveButton?.addEventListener('click', (event) => {
        event.preventDefault();
        const value = parseInt(maxTokensInput?.value || '', 10);
        
        if (Number.isFinite(value) && value >= 1024) {
            this.aiProvider.maxOutputTokens = value;
            this.saveGeminiMaxTokensToStorage();
            this.updateGeminiTokensStatus(tokensStatus, `Max tokens set to ${value.toLocaleString()}`, 'success');
        } else {
            this.updateGeminiTokensStatus(tokensStatus, 'Please enter a valid token limit (min 1024)', 'error');
        }
    });

    // Reset button handler
    tokensResetButton?.addEventListener('click', (event) => {
        event.preventDefault();
        this.aiProvider.maxOutputTokens = DEFAULT_GEMINI_MAX_TOKENS;
        this.removeGeminiMaxTokensFromStorage();
        if (maxTokensInput) {
            maxTokensInput.value = String(DEFAULT_GEMINI_MAX_TOKENS);
        }
        this.updateGeminiTokensStatus(tokensStatus, `Max tokens reset to ${DEFAULT_GEMINI_MAX_TOKENS.toLocaleString()}`, 'neutral');
    });

    // Enter key handler
    maxTokensInput?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            tokensSaveButton?.click();
        }
    });
}

export function updateGeminiTokensStatus(this: GeminiSettingsContext, element: HTMLElement | null, message: string | null = null, variant: AIStatusVariant = 'neutral') {
    if (!element) {
        return;
    }

    // The note carries the default itself, so there is no separate status banner.
    const current = this.aiProvider.maxOutputTokens;
    const base = current === DEFAULT_GEMINI_MAX_TOKENS
        ? `Maximum tokens for AI responses, for either provider. Default: ${DEFAULT_GEMINI_MAX_TOKENS.toLocaleString()}.`
        : `Maximum tokens for AI responses, for either provider. Currently ${current.toLocaleString()}. Default: ${DEFAULT_GEMINI_MAX_TOKENS.toLocaleString()}.`;
    element.textContent = message ? `${message} ${base}` : base;
    element.className = 'settings-help-text';
    if (variant === 'success') {
        element.classList.add('is-success');
    } else if (variant === 'error') {
        element.classList.add('is-error');
    }
}

export function syncGeminiControlsFromState(this: GeminiSettingsContext, { preserveStatus = true } = {}) {
    const keyInput = this.gemini?.elements?.keyInput;
    const nextValue = this.gemini?.apiKey ? this.gemini.apiKey : '';

    if (keyInput && keyInput.value !== nextValue) {
        keyInput.value = nextValue;
    }

    // Sync model select dropdown with current state
    const modelSelect = this.gemini?.elements?.modelSelect;
    if (modelSelect && this.gemini?.model && modelSelect.value !== this.gemini.model) {
        modelSelect.value = this.gemini.model;
    }

    const hasKey = Boolean(nextValue);
    const shouldUpdateStatus = !preserveStatus && !this.gemini?.pendingStatus;
    const shouldBootstrapStatus = preserveStatus && !this.gemini?.lastStatus && !this.gemini?.pendingStatus;

    if ((shouldUpdateStatus || shouldBootstrapStatus) && this.updateGeminiStatus) {
        const message = hasKey ? 'API key loaded' : 'Not set';
        const variant = hasKey ? 'success' : 'neutral';
        this.updateGeminiStatus(message, variant);
    }

    this.updateAIChatHeader();
}

export function flushPendingGeminiStatus(this: GeminiSettingsContext) {
    const pending = this.gemini?.pendingStatus;
    if (!pending) {
        return;
    }

    this.updateGeminiStatus(pending.message, pending.variant, pending.autoClearMs);
    this.gemini.pendingStatus = null;
}

export function updateGeminiStatus(this: GeminiSettingsContext, message: string, variant: AIStatusVariant = 'neutral', autoClearMs = 0) {
    const statusEl = this.gemini?.elements?.status;
    if (!statusEl || !message) {
        return;
    }

    const normalizedVariant: AIStatusVariant = ['success', 'error', 'neutral'].includes(variant) ? variant : 'neutral';
    statusEl.textContent = message;
    statusEl.classList.remove('is-success', 'is-error');
    if (normalizedVariant === 'success') {
        statusEl.classList.add('is-success');
    } else if (normalizedVariant === 'error') {
        statusEl.classList.add('is-error');
    }

    if (this.gemini.statusTimeoutId) {
        clearTimeout(this.gemini.statusTimeoutId);
    }

    this.gemini.lastStatus = { message, variant: normalizedVariant };
    this.gemini.pendingStatus = null;

    if (autoClearMs > 0) {
        this.gemini.statusTimeoutId = setTimeout(() => {
            if (!statusEl.isConnected) {
                return;
            }
            statusEl.textContent = normalizedVariant === 'neutral' ? 'Not set' : '';
            statusEl.classList.remove('is-success', 'is-error');
        }, autoClearMs);
    }
}

export function setGeminiApiKey(this: GeminiSettingsContext, value: string, { persist = false, updateUI = true }: { persist?: boolean; updateUI?: boolean } = {}) {
    const sanitized = (value || '').trim();
    if (sanitized === this.gemini.apiKey) {
        return;
    }

    this.gemini.apiKey = sanitized;

    if (updateUI && this.gemini.elements?.keyInput) {
        this.gemini.elements.keyInput.value = sanitized;
    }

    if (persist) {
        this.saveGeminiConfigToStorage({ includeApiKey: true });
    }
}

export function setGeminiModel(this: GeminiSettingsContext, value: string) {
    const sanitized = (value || '').trim();
    const nextModel = GEMINI_MODELS.find(({ id }) => id === sanitized)?.id ?? DEFAULT_GEMINI_MODEL;
    const previousModel = this.gemini.model;
    this.gemini.model = nextModel;

    const select = this.gemini.elements?.modelSelect;
    if (select && select.value !== this.gemini.model) {
        select.value = this.gemini.model;
    }

    if (this.gemini.model !== previousModel) {
        this.updateAIChatHeader();
        this.renderAIChatMessages();
    }
}

export async function loadGeminiConfigFromStorage(this: GeminiSettingsContext) {
    let loadedApiKey = '';
    let pendingStatus: GeminiState['pendingStatus'] = null;
    let readableCopy = false;

    try {
        const raw = this.safeLocalStorage.getItem(GEMINI_STORAGE_KEY);
        if (!raw) {
            this.setGeminiApiKey('', { persist: false, updateUI: false });
            this.gemini.pendingStatus = null;
            this.syncGeminiControlsFromState({ preserveStatus: true });
            return false;
        }

        let parsed: Record<string, unknown>;
        try {
            const raw_parsed = JSON.parse(raw);
            if (!raw_parsed || typeof raw_parsed !== 'object') {
                this.setGeminiApiKey('', { persist: false, updateUI: false });
                this.gemini.pendingStatus = null;
                this.syncGeminiControlsFromState({ preserveStatus: true });
                return false;
            }
            parsed = raw_parsed as Record<string, unknown>;
        } catch {
            console.warn('Gemini config storage corrupted — resetting.');
            this.safeLocalStorage.removeItem(GEMINI_STORAGE_KEY);
            this.setGeminiApiKey('', { persist: false, updateUI: false });
            this.gemini.pendingStatus = null;
            this.syncGeminiControlsFromState({ preserveStatus: true });
            return false;
        }
        if (!parsed || typeof parsed !== 'object') {
            this.setGeminiApiKey('', { persist: false, updateUI: false });
            this.gemini.pendingStatus = null;
            this.syncGeminiControlsFromState({ preserveStatus: true });
            return false;
        }

        if (typeof parsed.model === 'string' && parsed.model.trim()) {
            this.setGeminiModel(parsed.model.trim());
        }

        if (parsed.enc && parsed.payload) {
            const cryptoApi = this.getCrypto();
            if (!cryptoApi?.subtle) {
                console.warn('Encrypted Gemini API key stored but Web Crypto unavailable.');
                pendingStatus = {
                    message: 'Stored Gemini API key is encrypted, but this browser cannot decrypt it. Please re-enter it in Settings.',
                    variant: 'error',
                    autoClearMs: 9000
                };
            } else {
                try {
                    const key = await this.ensureGeminiEncryptionKey(cryptoApi);
                    if (!key) {
                        throw new Error('Encryption key unavailable');
                    }
                    const decrypted = await this.decryptString(parsed.payload as EncryptedPayload, cryptoApi, key);
                    if (typeof decrypted === 'string') {
                        loadedApiKey = decrypted.trim();
                    }
                } catch (error) {
                    console.warn('Failed to decrypt stored Gemini API key:', error);
                    pendingStatus = {
                        message: 'Failed to decrypt stored Gemini API key. Please re-enter it in Settings.',
                        variant: 'error',
                        autoClearMs: 9000
                    };
                }
            }
        }

        if (!loadedApiKey && typeof parsed.apiKey === 'string') {
            loadedApiKey = parsed.apiKey.trim();
        }

        if (!loadedApiKey && typeof parsed.fallback === 'string' && parsed.fallback.trim()) {
            try {
                loadedApiKey = atob(parsed.fallback.trim()).trim();
            } catch (decodeError) {
                console.warn('Failed to decode Gemini API key fallback:', decodeError);
            }
        }

        readableCopy = Boolean(loadedApiKey && (parsed.fallback || parsed.apiKey));
        if (loadedApiKey && pendingStatus) {
            pendingStatus = {
                message: 'Gemini API key loaded from local backup. Save it again to refresh secure storage when possible.',
                variant: 'neutral',
                autoClearMs: 9000
            };
        }
    } catch (error) {
        console.warn('Failed to load Gemini configuration:', error);
        if (!pendingStatus) {
            pendingStatus = {
                message: 'Failed to load Gemini configuration. Please verify your stored Gemini API key.',
                variant: 'error',
                autoClearMs: 9000
            };
        }
    }

    this.setGeminiApiKey(loadedApiKey, { persist: false, updateUI: false });
    // Earlier versions kept a readable copy of the key. Store only the encrypted form from now on.
    if (readableCopy && this.getCrypto()?.subtle && await this.encryptAndStoreGeminiApiKey(this.getCrypto())) {
        pendingStatus = null;
    }
    this.gemini.pendingStatus = pendingStatus;
    this.syncGeminiControlsFromState({ preserveStatus: Boolean(pendingStatus) });
    return Boolean(loadedApiKey);
}

export function saveGeminiConfigToStorage(this: GeminiSettingsContext, { includeApiKey = false, encryptedPayload = null }: GeminiSaveOptions = {}) {
    try {
        const payload: Record<string, unknown> = {
            model: this.gemini.model
        };

        // Preserve existing encrypted payload or API key if not explicitly provided
        if (encryptedPayload) {
            payload.enc = true;
            payload.payload = encryptedPayload;
        } else if (includeApiKey && this.gemini.apiKey) {
            payload.apiKey = this.gemini.apiKey;
        } else {
            // Preserve existing API key/encrypted data when saving other settings
            try {
                const existingRaw = this.safeLocalStorage.getItem(GEMINI_STORAGE_KEY);
                if (existingRaw) {
                    const existing = JSON.parse(existingRaw);
                    if (existing?.enc && existing?.payload) {
                        payload.enc = true;
                        payload.payload = existing.payload;
                        if (existing.fallback) {
                            payload.fallback = existing.fallback;
                        }
                    } else if (existing?.apiKey) {
                        payload.apiKey = existing.apiKey;
                    }
                }
            } catch (error) {
                console.warn('Failed to preserve existing Gemini API key during save:', error);
            }
        }

        // Use safe localStorage wrapper
        this.safeLocalStorage.setItem(GEMINI_STORAGE_KEY, JSON.stringify(payload));
    } catch (error) {
        console.warn('Failed to save Gemini configuration:', error);
    }
}

export function removeGeminiEncryptionKey(this: GeminiSettingsContext) {
    try {
        this.safeLocalStorage.removeItem(GEMINI_SECRET_STORAGE_KEY);
        this.gemini.encryptionKey = null;
    } catch (error) {
        console.warn('Failed to remove Gemini encryption key:', error);
    }
}

export async function ensureGeminiEncryptionKey(this: GeminiSettingsContext, cryptoApi: Crypto | null = this.getCrypto()) {
    if (!cryptoApi?.subtle) {
        return null;
    }

    if (this.gemini.encryptionKey) {
        return this.gemini.encryptionKey;
    }

    const cryptoKey = await loadOrCreateAesKey(this.safeLocalStorage, GEMINI_SECRET_STORAGE_KEY, cryptoApi);
    this.gemini.encryptionKey = cryptoKey;
    return cryptoKey;
}

export async function encryptAndStoreGeminiApiKey(this: GeminiSettingsContext, cryptoApi: Crypto | null = this.getCrypto()) {
    try {
        if (!cryptoApi?.subtle) {
            throw new Error('Web Crypto API unavailable');
        }

        const apiKey = this.gemini.apiKey || '';
        if (!apiKey) {
            this.saveGeminiConfigToStorage();
            return true;
        }

        const key = await this.ensureGeminiEncryptionKey(cryptoApi);
        if (!key) {
            throw new Error('Failed to prepare encryption key');
        }

        const payload = await this.encryptString(apiKey, cryptoApi, key);
        this.saveGeminiConfigToStorage({ encryptedPayload: payload });
        return true;
    } catch (error) {
        console.warn('Failed to encrypt Gemini API key:', error);
        return false;
    }
}

export function loadGeminiMaxTokensFromStorage(this: GeminiSettingsContext) {
    const stored = this.safeLocalStorage.getItem(GEMINI_MAX_TOKENS_STORAGE_KEY);
    if (stored !== null) {
        const value = parseInt(stored, 10);
        if (Number.isFinite(value) && value > 0) {
            return value;
        }
    }
    return DEFAULT_GEMINI_MAX_TOKENS;
}

export function saveGeminiMaxTokensToStorage(this: GeminiSettingsContext) {
    if (this.aiProvider.maxOutputTokens) {
        this.safeLocalStorage.setItem(GEMINI_MAX_TOKENS_STORAGE_KEY, String(this.aiProvider.maxOutputTokens));
    }
}

export function removeGeminiMaxTokensFromStorage(this: GeminiSettingsContext) {
    this.safeLocalStorage.removeItem(GEMINI_MAX_TOKENS_STORAGE_KEY);
}
