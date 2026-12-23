// Safe localStorage wrappers that gracefully handle quota and private-mode errors.
// Migrated from class GammaLedger during the TypeScript module split.

import { APP_CONFIG } from '@core/config'

export interface SafeLocalStorage {
    getItem(key: string): string | null
    setItem(key: string, value: string): boolean
    removeItem(key: string): boolean
}

export const safeLocalStorage: SafeLocalStorage = {
    getItem: (key: string): string | null => {
        try {
            return localStorage.getItem(key);
        } catch (error) {
            console.warn(`Failed to read from localStorage (key: ${key}):`, error);
            return null;
        }
    },
    setItem: (key: string, value: string): boolean => {
        try {
            localStorage.setItem(key, value);
            return true;
        } catch (error) {
            console.warn(`Failed to write to localStorage (key: ${key}):`, error);
            if ((error as DOMException).name === 'QuotaExceededError') {
                alert('Storage quota exceeded. Please clear some data or use a different browser.');
            } else if ((error as DOMException).name === 'SecurityError') {
                console.warn('localStorage is disabled in this browser (private mode?)');
            }
            return false;
        }
    },
    removeItem: (key: string): boolean => {
        try {
            localStorage.removeItem(key);
            return true;
        } catch (error) {
            console.warn(`Failed to remove from localStorage (key: ${key}):`, error);
            return false;
        }
    }
};

export const safeSessionStorage: SafeLocalStorage = {
    getItem: (key) => {
        try { return sessionStorage.getItem(key); } catch { return null; }
    },
    setItem: (key, value) => {
        try { sessionStorage.setItem(key, value); return true; } catch { return false; }
    },
    removeItem: (key) => {
        try { sessionStorage.removeItem(key); return true; } catch { return false; }
    }
};

/** Whether the journal has changes that are not in a file yet. Kept in the browser to survive a reload. */
export const hasUnsavedMark = (): boolean => safeLocalStorage.getItem(APP_CONFIG.STORAGE.UNSAVED_CHANGES) !== null;

export function setUnsavedMark(unsaved: boolean): void {
    if (unsaved === hasUnsavedMark()) return;
    if (unsaved) safeLocalStorage.setItem(APP_CONFIG.STORAGE.UNSAVED_CHANGES, '1');
    else safeLocalStorage.removeItem(APP_CONFIG.STORAGE.UNSAVED_CHANGES);
}
