// Finnhub settings: API key and rate limit, their controls and storage.

import { DEFAULT_FINNHUB_RATE_LIMIT, FINNHUB_RATE_LIMIT_STORAGE_KEY, FINNHUB_SECRET_STORAGE_KEY, FINNHUB_STORAGE_KEY } from '@core/config'
import { loadOrCreateAesKey } from '@utils/crypto'
import type { SafeLocalStorage } from '@core/storage'
import type { EncryptedPayload } from '@utils/crypto'
import type { AIStatusVariant, FinnhubState } from '@types-gl/integrations'

interface FinnhubSettingsContext {
    finnhub: FinnhubState
    safeLocalStorage: SafeLocalStorage
    getCrypto(): Crypto | null
    encryptString(plainText: string, cryptoApi: Crypto, key: CryptoKey): Promise<EncryptedPayload>
    decryptString(payload: EncryptedPayload, cryptoApi: Crypto, key: CryptoKey): Promise<string>
    markUnsavedChanges(): void
    // Finnhub settings
    getFinnhubStorageKey(): string
    getFinnhubSecretStorageKey(): string
    ensureFinnhubEncryptionKey(cryptoApi: Crypto | null): Promise<CryptoKey | null>
    encryptAndStoreFinnhubApiKey(cryptoApi: Crypto | null): Promise<boolean>
    setFinnhubApiKey(value: string, options?: { persist?: boolean; updateUI?: boolean; markUnsaved?: boolean }): void
    saveFinnhubConfigToStorage(): void
    removeFinnhubConfigFromStorage(): void
    saveFinnhubRateLimitToStorage(): void
    removeFinnhubRateLimitFromStorage(): void
    initializeFinnhubRateLimitControls(): void
    updateFinnhubStatus(message: string, variant?: AIStatusVariant, autoClearMs?: number): void
    updateFinnhubRateStatus(element: HTMLElement | null, message?: string | null, variant?: AIStatusVariant): void
    initMarketStatus(): void
    restartQuoteRefreshWithNewRate(): void
    updateActivePositionsTable(): void
}

export function initializeFinnhubControls(this: FinnhubSettingsContext) {
    const container = document.getElementById('finnhub-controls');
    if (!container) {
        return;
    }

    const input = document.getElementById('finnhub-api-key') as HTMLInputElement | null;
    const saveButton = document.getElementById('finnhub-save');
    const status = document.getElementById('finnhub-status');

    this.finnhub.elements = { container, input, saveButton, status };

    if (input) {
        input.value = this.finnhub.apiKey;
    }

    if (status) {
        const variant = this.finnhub.apiKey ? 'success' : 'neutral';
        const message = this.finnhub.apiKey ? 'API key loaded' : 'Not set';
        this.updateFinnhubStatus(message, variant, 4000);
    }

    const commit = async () => {
        const value = (input?.value || '').trim();
        this.setFinnhubApiKey(value, { persist: false, updateUI: true, markUnsaved: false });

        const cryptoApi = this.getCrypto();

        if (!value) {
            this.removeFinnhubConfigFromStorage();
            this.updateFinnhubStatus('API key cleared. Live prices disabled.', 'neutral', 5000);
            this.updateActivePositionsTable();
            this.initMarketStatus();
            return;
        }

        if (!cryptoApi?.subtle) {
            this.saveFinnhubConfigToStorage();
            this.updateFinnhubStatus('Finnhub API key saved (unencrypted — Web Crypto unavailable).', 'success', 6000);
            this.updateActivePositionsTable();
            this.initMarketStatus();
            return;
        }

        const encrypted = await this.encryptAndStoreFinnhubApiKey(cryptoApi);
        if (encrypted) {
            this.updateFinnhubStatus('Finnhub API key saved in this browser.', 'success', 5000);
        } else {
            this.saveFinnhubConfigToStorage();
            this.updateFinnhubStatus('Finnhub API key saved (unencrypted fallback).', 'neutral', 6000);
        }

        this.updateActivePositionsTable();
        this.initMarketStatus();
    };

    saveButton?.addEventListener('click', async (event) => {
        event.preventDefault();
        await commit();
    });

    input?.addEventListener('keydown', async (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            await commit();
        }
    });

    // Rate limit controls
    this.initializeFinnhubRateLimitControls();
}

export function initializeFinnhubRateLimitControls(this: FinnhubSettingsContext) {
    const rateLimitInput = document.getElementById('finnhub-rate-limit') as HTMLInputElement | null;
    const rateSaveButton = document.getElementById('finnhub-rate-save');
    const rateResetButton = document.getElementById('finnhub-rate-reset');
    const rateStatus = document.getElementById('finnhub-rate-status');

    // Initialize input with current value
    if (rateLimitInput) {
        rateLimitInput.value = String(this.finnhub.maxRequestsPerMinute);
    }

    // Update status display
    this.updateFinnhubRateStatus(rateStatus);

    // Save button handler
    rateSaveButton?.addEventListener('click', (event) => {
        event.preventDefault();
        const value = parseInt(rateLimitInput?.value || '', 10);
        
        if (Number.isFinite(value) && value > 0) {
            this.finnhub.maxRequestsPerMinute = value;
            this.saveFinnhubRateLimitToStorage();
            this.updateFinnhubRateStatus(rateStatus, `Rate limit set to ${value} requests/minute`, 'success');
            // Recalculate and restart quote refresh with new rate limit
            this.restartQuoteRefreshWithNewRate();
        } else {
            this.updateFinnhubRateStatus(rateStatus, 'Please enter a valid rate limit', 'error');
        }
    });

    // Reset button handler
    rateResetButton?.addEventListener('click', (event) => {
        event.preventDefault();
        this.finnhub.maxRequestsPerMinute = DEFAULT_FINNHUB_RATE_LIMIT;
        this.removeFinnhubRateLimitFromStorage();
        if (rateLimitInput) {
            rateLimitInput.value = String(DEFAULT_FINNHUB_RATE_LIMIT);
        }
        this.updateFinnhubRateStatus(rateStatus, `Rate limit reset to ${DEFAULT_FINNHUB_RATE_LIMIT}/minute`, 'neutral');
        // Recalculate and restart quote refresh with default rate limit
        this.restartQuoteRefreshWithNewRate();
    });

    // Enter key handler
    rateLimitInput?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            rateSaveButton?.click();
        }
    });
}

export function updateFinnhubRateStatus(this: FinnhubSettingsContext, element: HTMLElement | null, message: string | null = null, variant: AIStatusVariant = 'neutral') {
    if (!element) {
        return;
    }

    if (message) {
        element.textContent = message;
        element.className = 'finnhub-rate-status';
        if (variant === 'success') {
            element.classList.add('is-success');
        } else if (variant === 'error') {
            element.classList.add('is-error');
        }
        return;
    }

    // Default status based on current value
    const isDefault = this.finnhub.maxRequestsPerMinute === DEFAULT_FINNHUB_RATE_LIMIT;
    if (isDefault) {
        element.textContent = `Default: ${DEFAULT_FINNHUB_RATE_LIMIT}/min`;
        element.className = 'finnhub-rate-status';
    } else {
        element.textContent = `Custom: ${this.finnhub.maxRequestsPerMinute}/min`;
        element.className = 'finnhub-rate-status is-success';
    }
}

export function loadFinnhubRateLimitFromStorage(this: FinnhubSettingsContext) {
    const stored = this.safeLocalStorage.getItem(FINNHUB_RATE_LIMIT_STORAGE_KEY);
    if (stored !== null) {
        const value = parseInt(stored, 10);
        if (Number.isFinite(value) && value > 0) {
            return value;
        }
    }
    return DEFAULT_FINNHUB_RATE_LIMIT;
}

export function saveFinnhubRateLimitToStorage(this: FinnhubSettingsContext) {
    if (this.finnhub?.maxRequestsPerMinute) {
        this.safeLocalStorage.setItem(FINNHUB_RATE_LIMIT_STORAGE_KEY, String(this.finnhub.maxRequestsPerMinute));
    }
}

export function removeFinnhubRateLimitFromStorage(this: FinnhubSettingsContext) {
    this.safeLocalStorage.removeItem(FINNHUB_RATE_LIMIT_STORAGE_KEY);
}

export function updateFinnhubStatus(this: FinnhubSettingsContext, message: string, variant: AIStatusVariant = 'neutral', autoClearMs = 0) {
    const statusEl = this.finnhub?.elements?.status;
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

    if (this.finnhub.statusTimeoutId) {
        clearTimeout(this.finnhub.statusTimeoutId);
    }

    this.finnhub.lastStatus = { message, variant: normalizedVariant };

    if (autoClearMs > 0) {
        this.finnhub.statusTimeoutId = setTimeout(() => {
            if (!statusEl.isConnected) {
                return;
            }
            statusEl.textContent = normalizedVariant === 'neutral' ? 'Not set' : '';
            statusEl.classList.remove('is-success', 'is-error');
        }, autoClearMs);
    }
}

export function setFinnhubApiKey(this: FinnhubSettingsContext, value: string, { persist = false, updateUI = true, markUnsaved = false } = {}) {
    const sanitized = (value || '').trim();
    if (sanitized === this.finnhub.apiKey) {
        return;
    }

    this.finnhub.apiKey = sanitized;
    this.finnhub.cache.clear();
    this.finnhub.outstandingRequests.clear();

    if (updateUI && this.finnhub.elements?.input) {
        this.finnhub.elements.input.value = sanitized;
    }

    if (persist) {
        this.saveFinnhubConfigToStorage();
    }

    if (markUnsaved) {
        this.markUnsavedChanges();
    }
}

export function getFinnhubStorageKey(this: FinnhubSettingsContext) {
    return FINNHUB_STORAGE_KEY;
}

export function saveFinnhubConfigToStorage(this: FinnhubSettingsContext) {
    try {
        const payload = { apiKey: this.finnhub.apiKey };
        this.safeLocalStorage.setItem(this.getFinnhubStorageKey(), JSON.stringify(payload));
    } catch (error) {
        console.warn('Failed to save Finnhub configuration:', error);
    }
}

export function removeFinnhubConfigFromStorage(this: FinnhubSettingsContext) {
    try {
        this.safeLocalStorage.removeItem(this.getFinnhubStorageKey());
    } catch (error) {
        console.warn('Failed to remove Finnhub configuration:', error);
    }
}

export function getFinnhubSecretStorageKey(this: FinnhubSettingsContext) {
    return FINNHUB_SECRET_STORAGE_KEY;
}

export async function loadFinnhubConfigFromStorage(this: FinnhubSettingsContext) {
    try {
        const raw = this.safeLocalStorage.getItem(this.getFinnhubStorageKey());
        if (!raw) {
            return;
        }
        const parsed = JSON.parse(raw);
        if (!parsed) {
            return;
        }

        if (parsed.enc && parsed.payload) {
            const cryptoApi = this.getCrypto();
            if (!cryptoApi?.subtle) {
                console.warn('Encrypted Finnhub API key stored but Web Crypto unavailable.');
                this.updateFinnhubStatus('Stored Finnhub key is encrypted, but this browser cannot decrypt it.', 'error', 7000);
                return;
            }

            try {
                const key = await this.ensureFinnhubEncryptionKey(cryptoApi);
                if (!key) {
                    throw new Error('Encryption key unavailable');
                }
                const decrypted = await this.decryptString(parsed.payload, cryptoApi, key);
                if (decrypted) {
                    this.finnhub.apiKey = decrypted;
                }
            } catch (error) {
                console.warn('Failed to decrypt stored Finnhub API key:', error);
                this.updateFinnhubStatus('Failed to decrypt stored Finnhub API key.', 'error', 6000);
            }
            return;
        }

        if (typeof parsed.apiKey === 'string') {
            this.finnhub.apiKey = parsed.apiKey;
            // Stored readable when encryption was not possible. Encrypt it now if it is.
            const cryptoApi = this.getCrypto();
            if (cryptoApi?.subtle) {
                await this.encryptAndStoreFinnhubApiKey(cryptoApi);
            }
        }
    } catch (error) {
        console.warn('Failed to load Finnhub configuration:', error);
    }
}

export async function ensureFinnhubEncryptionKey(this: FinnhubSettingsContext, cryptoApi: Crypto | null = this.getCrypto()) {
    if (!cryptoApi?.subtle) {
        return null;
    }

    if (this.finnhub.encryptionKey) {
        return this.finnhub.encryptionKey;
    }

    const cryptoKey = await loadOrCreateAesKey(this.safeLocalStorage, this.getFinnhubSecretStorageKey(), cryptoApi);
    this.finnhub.encryptionKey = cryptoKey;
    return cryptoKey;
}

export async function encryptAndStoreFinnhubApiKey(this: FinnhubSettingsContext, cryptoApi: Crypto | null = this.getCrypto()) {
    try {
        if (!cryptoApi?.subtle) {
            throw new Error('Web Crypto API unavailable');
        }
        const apiKey = this.finnhub.apiKey || '';
        if (!apiKey) {
            this.removeFinnhubConfigFromStorage();
            return true;
        }

        const key = await this.ensureFinnhubEncryptionKey(cryptoApi);
        if (!key) {
            throw new Error('Failed to prepare encryption key');
        }

        const payload = await this.encryptString(apiKey, cryptoApi, key);
        this.safeLocalStorage.setItem(this.getFinnhubStorageKey(), JSON.stringify({ enc: true, payload }));
        return true;
    } catch (error) {
        console.warn('Failed to encrypt Finnhub API key:', error);
        return false;
    }
}
