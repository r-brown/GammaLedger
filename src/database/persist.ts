// src/database/persist.ts — Wave 11: Database persistence (save/load/export/import).
// Uses the .call(this, …) delegation pattern.

import {
    LOCAL_STORAGE_KEY,
    LEGACY_STORAGE_KEYS,
    RUNTIME_TRADE_FIELDS,
    RUNTIME_LEG_FIELDS,
    CURRENT_STORAGE_VERSION,
    APP_CONFIG
} from '@core/config'
import { parseStorageSchema, normalizeWatchlist } from '@core/migration'
import { hasUnsavedMark, safeLocalStorage, setUnsavedMark } from '@core/storage'
import { recallFile, rememberFile, type PickerFileHandle } from './file-memory'
import type { WatchlistEntry } from '@types-gl'
import type { ToastVariant } from '@types-gl/common'

type TradeRecord = Record<string, unknown>
type StorageSnapshot = Record<string, unknown>
const PERSISTED_LEG_PROVENANCE_FIELDS = new Set(['externalId', 'importGroupId', 'importSource']);

class StaleFileError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'StaleFileError';
    }
}

interface PickerWindow {
    showSaveFilePicker?: (options?: Record<string, unknown>) => Promise<PickerFileHandle>
    showOpenFilePicker?: (options?: Record<string, unknown>) => Promise<PickerFileHandle[]>
}

interface CachedQuote {
    value?: {
        price?: unknown
    }
}

export interface PersistContext {
    trades: TradeRecord[]
    watchlist: WatchlistEntry[]
    schwab?: { quoteCache?: Map<string, { price?: unknown; capturedAt?: string }> }
    currentFileHandle: PickerFileHandle | null
    currentFileName: string | null
    currentFileLastModified: number | null
    /** The stored journal as this tab last read or wrote it; undefined until then. */
    storedDatabaseText: string | null | undefined
    currentView: string
    hasUnsavedChanges: boolean
    supportsFileSystemAccess: boolean
    importMergeSelection: Set<unknown>
    importSummary: unknown

    isClosedStatus(status: unknown): boolean
    getTradeOpenStockShares(trade: TradeRecord): number
    getTradeShortShares(trade: TradeRecord): number
    isPmccTrade(trade: TradeRecord): boolean
    getNetOpenLongCallContracts(trade: TradeRecord): number
    getCachedQuote?(ticker: string): CachedQuote | null | undefined
    enrichTradeData(trade: TradeRecord): TradeRecord
    buildTradeStorageSnapshot(trade: TradeRecord): StorageSnapshot | null
    buildLegStorageSnapshot(leg: TradeRecord): StorageSnapshot | null
    getStorageTrades(): StorageSnapshot[]
    buildMCPContext(): unknown
    buildDatabasePayload(): StorageSnapshot
    saveWithFileSystemAPI(data: unknown): Promise<void>
    saveWithDownload(data: unknown): void
    loadWithFileSystemAPI(): Promise<void>
    loadWithFileInput(): void
    processLoadedData(data: Record<string, unknown>, metadata?: Record<string, unknown>): void
    saveToStorage(metadata?: Record<string, unknown>): void
    followOtherTab(): void
    showNotification(message: string, variant?: ToastVariant): void
    showLoadingIndicator(text?: string): void
    hideLoadingIndicator(): void
    updateDashboard(): void
    updateFileNameDisplay(): void
    updateTradesList(): void
    updateUnsavedIndicator(): void
    initializeAIChat(): void
    renderImportSummary(): void
    refreshImportMergeList(): void
    formatCurrency(value: number): string
    formatNumber(value: number, options?: { decimals?: number; useGrouping?: boolean }): string | null
    getTradeType(trade: TradeRecord): unknown
}

function normalizeLegAliasFields(leg: TradeRecord): TradeRecord {
    const normalized: TradeRecord = { ...leg };
    if (!normalized.orderType) {
        normalized.orderType = normalized.tradeType || normalized.order;
    }
    delete normalized.tradeType;
    delete normalized.order;
    return normalized;
}

function normalizeTradeAliasFields(trade: TradeRecord): TradeRecord {
    const normalized: TradeRecord = { ...trade };
    if (!normalized.openedDate) {
        normalized.openedDate = normalized.entryDate || '';
    }
    if (!normalized.closedDate) {
        normalized.closedDate = normalized.exitDate || '';
    }
    delete normalized.entryDate;
    delete normalized.exitDate;

    if (Array.isArray(normalized.legs)) {
        normalized.legs = normalized.legs.map((leg) => (
            leg && typeof leg === 'object'
                ? normalizeLegAliasFields(leg as TradeRecord)
                : leg
        ));
    }

    return normalized;
}

function setUnsavedChanges(app: PersistContext, unsaved: boolean): void {
    app.hasUnsavedChanges = unsaved;
    setUnsavedMark(unsaved);
    app.updateUnsavedIndicator();
}

/** A tab that started blank does not show the stored journal, so only a question can protect what is in no file. */
const hidesUnsavedChanges = (app: PersistContext): boolean =>
    app.storedDatabaseText === undefined && hasUnsavedMark() && safeLocalStorage.getItem(LOCAL_STORAGE_KEY) !== null;

/** Asks before replacing changes that this browser holds and this tab does not show. */
function mayReplaceHidden(app: PersistContext, action: string): boolean {
    return !hidesUnsavedChanges(app) || confirm(
        `This browser holds an earlier journal with changes that are not saved to a file. ${action} replaces it. Continue?\n\n`
        + 'To see it first, choose Cancel, set Startup behavior in Settings to load from this browser\'s cache, and reload the page.'
    );
}

/** Asks before another file replaces changes that are in no file yet. */
function mayReplaceData(app: PersistContext, fileName: string): boolean {
    if (!app.hasUnsavedChanges) return mayReplaceHidden(app, `Opening "${fileName}"`);
    return confirm(`You have changes that are not saved to a file. Opening "${fileName}" replaces them. Open it anyway?`);
}

/** After the journal of this tab went to a file: updates the browser copy, unless the user keeps the one there. */
function finishFileSave(app: PersistContext, message: string): void {
    app.showNotification(message, 'success');
    app.saveToStorage({ fileName: app.currentFileName });
    if (safeLocalStorage.getItem(LOCAL_STORAGE_KEY) === app.storedDatabaseText) {
        setUnsavedChanges(app, false);
    } else {
        // The browser copy is another journal: whether that one is in a file has not changed.
        app.hasUnsavedChanges = false;
        app.updateUnsavedIndicator();
    }
}

function duplicateTradeIdRepairCount(parsed: unknown): number {
    if (!parsed || typeof parsed !== 'object') return 0;
    const repairs = (parsed as Record<string, unknown>)._migrationRepairs;
    if (!repairs || typeof repairs !== 'object') return 0;
    const count = Number((repairs as Record<string, unknown>).duplicateTradeIds);
    return Number.isInteger(count) && count > 0 ? count : 0;
}

export function getStorageTrades(this: PersistContext): StorageSnapshot[] {
    if (!Array.isArray(this.trades)) {
        return [];
    }

    // Capture latest market price for awaiting-coverage trades from the Schwab
    // or Finnhub quote cache so MCP and reload-time Unrealized G/L stay in sync without a
    // live API call. Mutates the in-memory trade record (these are persisted,
    // not runtime, fields).
    let snapshotChanged = false;
    const needsSnapshot = (t: TradeRecord): boolean => {
        if (!t || typeof t !== 'object') return false;
        if (this.isClosedStatus(t.status)) return false;
        const heldShares = this.getTradeOpenStockShares(t);
        const heldLeap = this.isPmccTrade(t) ? this.getNetOpenLongCallContracts(t) : 0;
        return heldShares > 0 || heldLeap > 0 || this.getTradeShortShares(t) > 0;
    };
    this.trades.forEach((trade: TradeRecord) => {
        if (!needsSnapshot(trade)) return;
        const ticker = (trade.ticker || '').toString().trim().toUpperCase();
        if (!ticker) return;
        const schwabQuote = this.schwab?.quoteCache?.get(ticker);
        const cached = this.getCachedQuote ? this.getCachedQuote(ticker) : null;
        const schwabPrice = Number(schwabQuote?.price);
        const hasSchwabPrice = Number.isFinite(schwabPrice) && schwabPrice > 0;
        const price = hasSchwabPrice ? schwabPrice : Number(cached?.value?.price);
        if (Number.isFinite(price) && price > 0) {
            trade.marketPriceSnapshot = price;
            trade.marketPriceSnapshotAt = hasSchwabPrice && schwabQuote?.capturedAt
                ? schwabQuote.capturedAt
                : new Date().toISOString();
            snapshotChanged = true;
        }
    });

    // Re-enrich any trade with held stock/LEAP so unrealizedPL & marketValue
    // reflect the latest snapshot price before MCP context is built.
    if (snapshotChanged) {
        this.trades = this.trades.map(t => (needsSnapshot(t) ? this.enrichTradeData(t) : t));
    }

    return this.trades
        .map((trade: TradeRecord) => this.buildTradeStorageSnapshot(trade))
        .filter((trade): trade is StorageSnapshot => Boolean(trade));
}

export function buildTradeStorageSnapshot(this: PersistContext, trade: TradeRecord): StorageSnapshot | null {
    if (!trade || typeof trade !== 'object') {
        return null;
    }

    const snapshot: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(trade)) {
        if (RUNTIME_TRADE_FIELDS.has(key)) {
            continue;
        }

        if (key === 'legs') {
            if (!Array.isArray(value)) {
                snapshot.legs = [];
            } else {
                const legs = value
                    .map((leg: unknown) => (
                        leg && typeof leg === 'object'
                            ? this.buildLegStorageSnapshot(leg as TradeRecord)
                            : null
                    ))
                    .filter((leg): leg is StorageSnapshot => Boolean(leg));
                snapshot.legs = legs;
            }
            continue;
        }

        if (value === undefined) {
            continue;
        }

        if (value === null) {
            snapshot[key] = null;
            continue;
        }

        if (Array.isArray(value)) {
            snapshot[key] = value.map((item) => (typeof item === 'object' && item !== null ? { ...item } : item));
            continue;
        }

        if (typeof value === 'object') {
            snapshot[key] = { ...(value as Record<string, unknown>) };
            continue;
        }

        snapshot[key] = value;
    }

    if (!Array.isArray(snapshot.legs)) {
        snapshot.legs = [];
    }

    return snapshot;
}

export function buildLegStorageSnapshot(leg: TradeRecord): StorageSnapshot | null {
    if (!leg || typeof leg !== 'object') {
        return null;
    }

    let canonicalLeg = normalizeLegAliasFields(leg);
    // An inferred share price is saved as unpriced, so it is derived again from the puts.
    if (canonicalLeg.priceInferred) {
        canonicalLeg = { ...canonicalLeg, strike: null, premium: 0 };
    }
    const snapshot: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(canonicalLeg)) {
        if (RUNTIME_LEG_FIELDS.has(key)) {
            continue;
        }

        if (key === 'tradeType' || key === 'order') {
            continue;
        }

        if (PERSISTED_LEG_PROVENANCE_FIELDS.has(key) && (value === null || value === '')) {
            continue;
        }

        if (value === undefined) {
            continue;
        }

        if (value === null) {
            snapshot[key] = null;
            continue;
        }

        if (Array.isArray(value)) {
            snapshot[key] = value.slice();
            continue;
        }

        if (typeof value === 'object') {
            snapshot[key] = { ...(value as Record<string, unknown>) };
            continue;
        }

        snapshot[key] = value;
    }

    return snapshot;
}

export function buildDatabasePayload(this: PersistContext): StorageSnapshot {
    return {
        version: CURRENT_STORAGE_VERSION,
        exportDate: new Date().toISOString(),
        trades: this.getStorageTrades(),
        mcpContext: this.buildMCPContext(),
        watchlist: this.watchlist
    };
}

export async function saveDatabase(this: PersistContext): Promise<void> {
    this.showLoadingIndicator('Saving...');

    try {
        const data = this.buildDatabasePayload();

        if (this.supportsFileSystemAccess) {
            await this.saveWithFileSystemAPI(data);
        } else {
            this.saveWithDownload(data);
        }

        finishFileSave(this, 'Database saved successfully!');
    } catch (error) {
        console.error('Save error:', error);
        const errorName = (error as { name?: string })?.name;
        if (errorName === 'AbortError') {
            // User cancelled the file picker — no-op.
        } else if (errorName === 'StaleFileError') {
            this.showNotification((error as Error).message, 'error');
        } else {
            try {
                const data = this.buildDatabasePayload();
                this.saveWithDownload(data);
                finishFileSave(this, 'Database saved as download!');
            } catch (_fallbackError) {
                this.showNotification('Failed to save database', 'error');
            }
        }
    }

    this.hideLoadingIndicator();
}

export async function saveWithFileSystemAPI(this: PersistContext, data: unknown): Promise<void> {
    const pickerWindow = window as unknown as PickerWindow;
    if (!pickerWindow.showSaveFilePicker) {
        throw new Error('File System Access API unavailable');
    }

    // After a reload: the file this journal belongs to, if its last known state is known too.
    if (!this.currentFileHandle && this.currentFileName && this.currentFileLastModified !== null) {
        this.currentFileHandle = await recallFile(this.currentFileName);
    }

    if (!this.currentFileHandle) {
        this.currentFileHandle = await pickerWindow.showSaveFilePicker({
            suggestedName: 'gammaledger.json',
            types: [{
                description: 'JSON files',
                accept: { 'application/json': ['.json'] }
            }]
        });
    } else if (this.currentFileLastModified !== null) {
        // Guard against overwriting a version of the file that changed on disk
        // since it was loaded (e.g. synced in from another device) — see #53.
        const onDiskFile = await this.currentFileHandle.getFile();
        if (onDiskFile.lastModified !== this.currentFileLastModified) {
            throw new StaleFileError(
                `"${this.currentFileHandle.name}" has changed on disk since you loaded it (possibly edited on another device). Reload the file before saving to avoid overwriting those changes.`
            );
        }
    }

    const writable = await this.currentFileHandle.createWritable();
    await writable.write(JSON.stringify(data, null, 2));
    await writable.close();

    await rememberFile(this.currentFileHandle);
    const savedFile = await this.currentFileHandle.getFile();
    this.currentFileLastModified = savedFile.lastModified;
    this.currentFileName = this.currentFileHandle.name;
    this.updateFileNameDisplay();
}

export function saveWithDownload(this: PersistContext, data: unknown): void {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gammaledger.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    this.currentFileName = 'gammaledger.json';
    this.updateFileNameDisplay();
}

export async function loadDatabase(this: PersistContext): Promise<void> {
    this.showLoadingIndicator('Loading...');

    try {
        if (this.supportsFileSystemAccess) {
            await this.loadWithFileSystemAPI();
        } else {
            this.loadWithFileInput();
        }
    } catch (error) {
        if ((error as { name?: string })?.name !== 'AbortError') {
            console.error('Load error:', error);
            // Our own messages ("… not a valid GammaLedger JSON file", "Invalid database import: …") say what to fix.
            const detail = error instanceof Error && error.message ? error.message : '';
            this.showNotification(detail ? `Could not open the file. ${detail}` : 'Failed to open file. Please try again.', 'error');
        }
    }

    this.hideLoadingIndicator();
}

export async function loadWithFileSystemAPI(this: PersistContext): Promise<void> {
    const pickerWindow = window as unknown as PickerWindow;
    if (!pickerWindow.showOpenFilePicker) {
        throw new Error('File System Access API unavailable');
    }

    const [fileHandle] = await pickerWindow.showOpenFilePicker({
        types: [{
            description: 'JSON files',
            accept: { 'application/json': ['.json'] }
        }]
    });

    const file = await fileHandle.getFile();
    const text = await file.text();
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        throw new Error(`"${fileHandle.name}" does not appear to be a valid GammaLedger JSON file.`);
    }

    if (!mayReplaceData(this, fileHandle.name)) return;
    this.processLoadedData(data as Record<string, unknown>, { fileName: fileHandle.name, fileLastModified: file.lastModified, source: 'file-open' });
    this.currentFileHandle = fileHandle;
    await rememberFile(fileHandle);
    this.showNotification(`Loaded ${this.trades.length} trades successfully!`, 'success');
}

export function loadWithFileInput(this: PersistContext): void {
    const fileInput = document.getElementById('file-input') as HTMLInputElement | null;
    if (!fileInput) return;
    fileInput.onchange = (e) => {
        const target = e.target as HTMLInputElement;
        const file = target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (ev) => {
                try {
                    const result = (ev.target as FileReader).result;
                    const data = JSON.parse(result as string);
                    if (!mayReplaceData(this, file.name)) {
                        fileInput.value = '';
                        return;
                    }
                    this.processLoadedData(data, { fileName: file.name, source: 'file-open' });
                    this.showNotification(`Loaded ${this.trades.length} trades successfully!`, 'success');
                } catch (error) {
                    const detail = error instanceof SyntaxError || !(error instanceof Error) ? '' : ` ${error.message}`;
                    this.showNotification(`"${file.name}" is not a valid GammaLedger database.${detail}`, 'error');
                }
                fileInput.value = '';
            };
            reader.readAsText(file);
        } else {
            fileInput.value = '';
        }
    };
    fileInput.click();
}

export function exportToCSV(this: PersistContext): void {
    const headers = [
        'Ticker', 'Strategy', 'Trade Type', 'Strike', 'Defined Risk Width', 'Qty', 'Exit Price', 'DTE', 'Days Held',
        'Entry Date', 'Expiration Date', 'Exit Date', 'Max Risk', 'P&L', 'ROI %', 'Weekly ROI %', 'Monthly ROI %', 'Annual ROI %', 'Status',
        'Stock Price at Entry', 'Fees', 'Max Risk Override', 'IV Rank', 'Notes', 'Exit Reason', 'Dividends'
    ];

    const escapeCsv = (value: unknown): string => {
        if (value === null || value === undefined) {
            return '';
        }

        let text = String(value);
        // A spreadsheet runs text that starts like a formula. The apostrophe makes it plain text; amounts stay numbers.
        if (/^[=+\-@\t\r\n]/.test(text) && !/^[+-]\$?[\d,]*\.?\d+%?$/.test(text)) {
            text = `'${text}`;
        }

        if (/[",\r\n]/.test(text)) {
            return `"${text.replace(/"/g, '""')}"`;
        }

        return text;
    };

    const sanitize = (value: unknown): string => {
        if (value === null || value === undefined) {
            return '';
        }
        return value === '—' ? '' : String(value);
    };

    const formatCurrencyValue = (value: unknown): string => {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) {
            return '';
        }
        return sanitize(this.formatCurrency(numeric));
    };

    const formatNumberValue = (value: unknown, decimals = 0): string => {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) {
            return '';
        }
        return sanitize(this.formatNumber(numeric, { decimals, useGrouping: true }));
    };

    const formatPercentValue = (value: unknown): string => {
        if (value === null || value === undefined) {
            return '';
        }
        const numeric = Number(value);
        if (numeric === Number.POSITIVE_INFINITY) {
            return 'Infinite';
        }
        if (!Number.isFinite(numeric)) {
            return '';
        }
        const formatted = sanitize(this.formatNumber(numeric, { decimals: 2, useGrouping: true }));
        return formatted ? `${formatted}%` : `${numeric.toFixed(2)}%`;
    };

    const formatOptionalCurrency = (value: unknown): string => (value === null || value === undefined ? '' : formatCurrencyValue(value));
    const formatOptionalNumber = (value: unknown, decimals = 0): string => (value === null || value === undefined ? '' : formatNumberValue(value, decimals));

    const rows = this.trades.map((trade: TradeRecord) => {
        const fields = [
            trade.ticker ?? '',
            trade.strategy ?? '',
            this.getTradeType(trade) ?? '',
            formatOptionalCurrency(trade.strikePrice),
            formatOptionalCurrency(trade.definedRiskWidth),
            formatOptionalNumber(Math.abs(Number(trade.quantity)), 0),
            formatOptionalCurrency(trade.exitPrice),
            formatOptionalNumber(trade.dte, 0),
            formatOptionalNumber(trade.daysHeld, 0),
            trade.openedDate ?? '',
            trade.expirationDate ?? '',
            trade.closedDate ?? '',
            formatOptionalCurrency(trade.maxRisk),
            formatOptionalCurrency(trade.pl),
            formatPercentValue(trade.roi),
            formatPercentValue(trade.weeklyROI),
            formatPercentValue(trade.monthlyROI),
            formatPercentValue(trade.annualizedROI),
            trade.status ?? '',
            formatOptionalCurrency(trade.stockPriceAtEntry),
            formatOptionalCurrency(trade.fees),
            formatOptionalCurrency(trade.maxRiskOverride),
            formatOptionalNumber(trade.ivRank, 2),
            trade.notes ?? '',
            trade.exitReason ?? '',
            trade.dividendTotal ? formatOptionalCurrency(trade.dividendTotal) : ''
        ];

        return fields.map(escapeCsv).join(',');
    });

    const csvContent = [
        headers.map(escapeCsv).join(','),
        ...rows
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = 'options_trades_enhanced.csv';
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
}

export function processLoadedData(
    this: PersistContext,
    data: Record<string, unknown>,
    metadata: Record<string, unknown> = {}
): void {
    const parsed = parseStorageSchema(data);
    const repairedTradeIds = duplicateTradeIdRepairCount(parsed);

    this.trades = parsed.trades.map(trade => {
        const updatedTrade = normalizeTradeAliasFields(trade as unknown as Record<string, unknown>);
        if (updatedTrade.tradeReasoning && !updatedTrade.notes) {
            updatedTrade.notes = updatedTrade.tradeReasoning;
            delete updatedTrade.tradeReasoning;
        }
        return this.enrichTradeData(updatedTrade);
    });

    this.watchlist = normalizeWatchlist((parsed as unknown as Record<string, unknown>).watchlist);

    // Another journal: the next save must not go to the file of the one before.
    this.currentFileHandle = null;
    this.currentFileLastModified = typeof metadata.fileLastModified === 'number' ? metadata.fileLastModified : null;
    const metadataFileName = typeof metadata.fileName === 'string' ? metadata.fileName : '';
    if (metadataFileName) {
        this.currentFileName = metadataFileName;
    } else if (!this.currentFileName) {
        this.currentFileName = 'Unsaved Database';
    }

    setUnsavedChanges(this, repairedTradeIds > 0);
    this.saveToStorage({ fileName: this.currentFileName, source: metadata.source || 'import' });
    this.updateDashboard();
    if (this.currentView === 'trades-list') {
        this.updateTradesList();
    }
    this.updateFileNameDisplay();
    this.initializeAIChat();

    this.importSummary = null;
    this.importMergeSelection.clear();
    this.renderImportSummary();
    this.refreshImportMergeList();
    if (repairedTradeIds > 0) {
        this.showNotification(
            `${repairedTradeIds} duplicate trade ID${repairedTradeIds === 1 ? '' : 's'} repaired. Save Database to persist the repair.`,
            'warning'
        );
    }
}

export function newDatabase(this: PersistContext): void {
    if (this.hasUnsavedChanges) {
        if (!confirm('You have unsaved changes. Are you sure you want to create a new database?')) {
            return;
        }
    } else if (!mayReplaceHidden(this, 'Creating a new database')) {
        return;
    }

    this.trades = [];
    this.watchlist = [];
    this.currentFileHandle = null;
    this.currentFileLastModified = null;
    this.currentFileName = 'Unsaved Database';
    setUnsavedChanges(this, false);
    this.updateFileNameDisplay();
    this.saveToStorage({ fileName: this.currentFileName });
    this.updateDashboard();
    this.showNotification('New database created', 'success');
    this.initializeAIChat();
}

function notSavedMessage(error?: unknown): string {
    const reason = error instanceof Error && error.message ? ` (${error.message})` : '';
    return `Your changes were not saved in this browser${reason}. Use Save Database to keep them in a file.`;
}

export function saveToStorage(this: PersistContext, metadata: Record<string, unknown> = {}): void {
    try {
        const timestamp = new Date().toISOString();
        const payload = parseStorageSchema({
            version: CURRENT_STORAGE_VERSION,
            exportDate: timestamp,
            timestamp,
            fileName: (metadata.fileName as string) || this.currentFileName || 'Unsaved Database',
            fileLastModified: this.currentFileLastModified,
            trades: this.getStorageTrades(),
            mcpContext: this.buildMCPContext(),
            watchlist: this.watchlist
        });
        const stored = safeLocalStorage.getItem(LOCAL_STORAGE_KEY);
        if (this.storedDatabaseText !== undefined && stored !== null && stored !== this.storedDatabaseText) {
            this.showNotification('Your journal was just changed in another tab, so your last change here was not saved. Check the journal and make the change again.', 'error');
            // Not now: the caller is still working with the trades of this tab.
            setTimeout(() => this.followOtherTab(), 0);
            return;
        }
        if (!mayReplaceHidden(this, 'Saving here')) {
            this.showNotification('The journal kept in this browser was not replaced. Changes made in this tab are kept only when you use Save Database.', 'warning');
            return;
        }
        const text = JSON.stringify(payload);
        if (!safeLocalStorage.setItem(LOCAL_STORAGE_KEY, text)) {
            this.showNotification(notSavedMessage(), 'error');
            return;
        }
        this.storedDatabaseText = text;
        LEGACY_STORAGE_KEYS.forEach(key => {
            if (key && key !== LOCAL_STORAGE_KEY) {
                safeLocalStorage.removeItem(key);
            }
        });
    } catch (e) {
        console.warn('Failed to save to localStorage:', e);
        this.showNotification(notSavedMessage(e), 'error');
    }
}

const hasTradeList = (raw: unknown): boolean =>
    Array.isArray(raw) || Boolean(raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).trades));

/** Opens a stored database, or throws without changing anything when it cannot be read. */
export function openStoredDatabase(app: PersistContext, raw: unknown): void {
    const parsed = parseStorageSchema(raw);
    const repairedTradeIds = duplicateTradeIdRepairCount(parsed);
    app.trades = parsed.trades.map(trade => {
        const normalized = normalizeTradeAliasFields(trade as unknown as Record<string, unknown>);
        if (normalized.tradeReasoning && !normalized.notes) {
            normalized.notes = normalized.tradeReasoning;
        }
        delete normalized.tradeReasoning;
        return app.enrichTradeData(normalized);
    });

    const metadata = parsed as unknown as Record<string, unknown>;
    app.watchlist = normalizeWatchlist(metadata.watchlist);
    if (metadata.fileName) {
        app.currentFileName = String(metadata.fileName);
    }
    app.currentFileHandle = null;
    // The file itself is found again on the next save (recallFile).
    app.currentFileLastModified = parsed.fileLastModified ?? null;
    setUnsavedChanges(app, repairedTradeIds > 0 || hasUnsavedMark());
    if (repairedTradeIds > 0) {
        app.saveToStorage({ fileName: app.currentFileName, source: 'duplicate-id-repair' });
        app.showNotification(
            `${repairedTradeIds} duplicate trade ID${repairedTradeIds === 1 ? '' : 's'} repaired. Save Database to update the database file.`,
            'warning'
        );
    }
    app.updateFileNameDisplay();
}

/** Keeps the unreadable copy: the next save would otherwise overwrite the only copy of it. */
function keepUnreadableDatabase(app: PersistContext, text: string, error: unknown): void {
    const kept = safeLocalStorage.setItem(APP_CONFIG.STORAGE.LOCAL_DATABASE_RECOVERY, text);
    app.trades = [];
    app.currentFileName = 'Unsaved Database';
    app.updateFileNameDisplay();
    const reason = error instanceof Error && error.message ? ` (${error.message})` : '';
    app.showNotification(
        `Your saved database could not be opened${reason}. ${kept ? 'A copy was kept in this browser. ' : ''}Use Load Database to open your database file.`,
        'error'
    );
}

/**
 * Loads this browser's cached database; the caller shows it. Resolves true whenever a stored database exists, even
 * with no trades or when it could not be read, so startup never replaces it with sample data.
 */
export async function loadFromStorage(this: PersistContext): Promise<boolean> {
    const current = safeLocalStorage.getItem(LOCAL_STORAGE_KEY);
    this.storedDatabaseText = current;
    let text = current;
    try {
        if (current) {
            const raw: unknown = JSON.parse(current);
            if (hasTradeList(raw)) {
                openStoredDatabase(this, raw);
                return true;
            }
        }

        for (const key of LEGACY_STORAGE_KEYS) {
            text = safeLocalStorage.getItem(key);
            if (!text) {
                continue;
            }
            const raw: unknown = JSON.parse(text);
            if (hasTradeList(raw)) {
                openStoredDatabase(this, raw);
                // Saving under the current key also removes the old one.
                this.saveToStorage({ fileName: this.currentFileName });
                return true;
            }
        }

        text = current;
        if (text) {
            throw new Error('It holds no list of trades');
        }
    } catch (e) {
        console.warn('Failed to load from localStorage:', e);
        if (text) {
            keepUnreadableDatabase(this, text, e);
            return true;
        }
    }

    return false;
}
