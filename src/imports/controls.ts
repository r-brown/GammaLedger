// src/imports/controls.js — Wave 7: Import UI controls setup.
// Uses the .call(this, …) delegation pattern.

import type { EnrichedTrade, ImportContext, ImportLogEntry, ImportResult, ImportSummary, ImportSummaryDetails, ImportTransaction, ToastVariant } from '@types-gl'

interface ImportControlsContext {
    trades: EnrichedTrade[]
    currentFilteredTrades: EnrichedTrade[]
    currentFileName: string | null
    importControlsInitialized: boolean
    importSummary: ImportSummary | null
    importMergeSelection: Set<string>
    tradeMergeSelection: Set<string>
    tradesMergeInitialized: boolean
    tradesMergePanelOpen: boolean

    handleOfxFileSelection(event: Event): Promise<void>
    handleRobinhoodCsvFileSelection(event: Event): void
    handleSchwabCsvFileSelection(event: Event): void
    detectCsvFormat(raw: string): 'robinhood' | 'schwab' | 'unknown'
    openCsvColumnMapper(raw: string, context?: ImportContext): void
    importOfxFile(file: File, context?: ImportContext): Promise<void>
    importOfxContent(raw: string, context?: ImportContext): Promise<void>
    importRobinhoodCsvContent(raw: string, context?: ImportContext): Promise<void>
    importSchwabCsvContent(raw: string, context?: ImportContext): Promise<void>
    parseOfx(raw: string): { transactions: ImportTransaction[] }
    buildOfxImportPayload(parsed: { transactions: ImportTransaction[] }, context?: ImportContext): ImportResult
    applyOfxImportResult(importResult: ImportResult, context?: ImportContext): void
    parseRobinhoodCsv(raw: string): { transactions: ImportTransaction[] }
    buildRobinhoodImportPayload(parsed: { transactions: ImportTransaction[] }, context?: ImportContext): ImportResult
    applyRobinhoodImportResult(importResult: ImportResult, context?: ImportContext): void

    approveSelectedImportTrades(): void
    discardSelectedImportTrades(): void
    mergeSelectedImportTrades(): void
    mergeSelectedTradesFromList(): void
    refreshImportMergeList(): void
    updateImportSummary(details?: ImportSummaryDetails): void
    renderImportSummary(): void
    appendImportLog(entry: Partial<ImportLogEntry>): void

    setupTradesMergeControls(): void
    toggleTradesMergePanel(forceOpen?: boolean | null): void
    updateTradesMergeToggleLabel(): void
    updateMergeColumnVisibility(): void
    updateTradesGridMergeColumnVisibility?(): void
    refreshTradesMergePanelContents(): void
    renderTradeMergeSelectionSummary(): void
    renderTradeMergeGroups(trades?: EnrichedTrade[]): void
    updateTradesMergeButtonState(): void
    syncTradeSelectionCheckboxes(): void
    syncSelectAllCheckbox(): void
    refreshTradesGridSelectionState?(): void
    handleSelectAllTrades(checked: boolean): void

    enrichTradeData(trade: Record<string, unknown>): EnrichedTrade
    saveToStorage(metadata?: Record<string, unknown>): void
    markUnsavedChanges(): void
    updateDashboard(): void
    showView(viewName: string): void
    showNotification(message: string, type?: ToastVariant): void
    showLoadingIndicator(text?: string): void
    hideLoadingIndicator(): void
}

function getSelectableVisibleTrades(context: ImportControlsContext): EnrichedTrade[] {
    const source = Array.isArray(context.currentFilteredTrades)
        ? context.currentFilteredTrades
        : context.trades;
    return (Array.isArray(source) ? source : [])
        .filter((trade) => trade && trade.id !== undefined && trade.id !== null);
}

function hasTradeSelection(context: ImportControlsContext, id: unknown): boolean {
    const key = String(id ?? '');
    if (!key || !(context.tradeMergeSelection instanceof Set)) {
        return false;
    }
    return Array.from(context.tradeMergeSelection).some(value => String(value) === key);
}

function removeTradeSelection(context: ImportControlsContext, id: unknown): void {
    const key = String(id ?? '');
    if (!key || !(context.tradeMergeSelection instanceof Set)) {
        return;
    }
    Array.from(context.tradeMergeSelection).forEach(value => {
        if (String(value) === key) {
            context.tradeMergeSelection.delete(value);
        }
    });
}

export function setupImportControls(this: ImportControlsContext) {
    if (this.importControlsInitialized) {
        return;
    }

    const ofxButton = document.getElementById('import-ofx-btn');
    const ofxInput = document.getElementById('import-ofx-input') as HTMLInputElement | null;

    if (ofxButton && ofxInput) {
        ofxButton.addEventListener('click', (event) => {
            event.preventDefault();
            ofxInput.value = '';
            ofxInput.click();
        });

        ofxInput.addEventListener('change', (event) => {
            this.handleOfxFileSelection(event);
        });
    }

    const robinhoodButton = document.getElementById('import-robinhood-btn');
    const robinhoodInput = document.getElementById('import-robinhood-input') as HTMLInputElement | null;

    if (robinhoodButton && robinhoodInput) {
        robinhoodButton.addEventListener('click', (event) => {
            event.preventDefault();
            robinhoodInput.value = '';
            robinhoodInput.click();
        });

        robinhoodInput.addEventListener('change', (event) => {
            this.handleRobinhoodCsvFileSelection(event);
        });
    }

    const schwabButton = document.getElementById('import-schwab-btn');
    const schwabInput = document.getElementById('import-schwab-input') as HTMLInputElement | null;

    if (schwabButton && schwabInput) {
        schwabButton.addEventListener('click', (event) => {
            event.preventDefault();
            schwabInput.value = '';
            schwabInput.click();
        });

        schwabInput.addEventListener('change', (event) => {
            this.handleSchwabCsvFileSelection(event);
        });
    }

    const mergeButton = document.getElementById('import-merge-btn');
    if (mergeButton) {
        mergeButton.addEventListener('click', (event) => {
            event.preventDefault();
            this.mergeSelectedImportTrades();
        });
    }

    const approveSelectedButton = document.getElementById('import-approve-selected');
    if (approveSelectedButton) {
        approveSelectedButton.addEventListener('click', (event) => {
            event.preventDefault();
            this.approveSelectedImportTrades();
        });
    }

    const discardSelectedButton = document.getElementById('import-discard-selected');
    if (discardSelectedButton) {
        discardSelectedButton.addEventListener('click', (event) => {
            event.preventDefault();
            this.discardSelectedImportTrades();
        });
    }

    const mergeHintButton = document.getElementById('import-merge-hint-btn');
    if (mergeHintButton) {
        mergeHintButton.addEventListener('click', (event) => {
            event.preventDefault();
            this.showView('trades-list');
            this.setupTradesMergeControls();
            this.toggleTradesMergePanel(true);
        });
    }

    // Drag-and-drop support
    const dropzone = document.getElementById('import-dropzone');
    if (dropzone) {
        ['dragenter', 'dragover'].forEach((evt) => {
            dropzone.addEventListener(evt, (e) => {
                e.preventDefault();
                e.stopPropagation();
                dropzone.classList.add('is-drag-over');
            });
        });
        ['dragleave', 'drop'].forEach((evt) => {
            dropzone.addEventListener(evt, (e) => {
                e.preventDefault();
                e.stopPropagation();
                dropzone.classList.remove('is-drag-over');
            });
        });
        dropzone.addEventListener('drop', (e) => {
            const files = e.dataTransfer?.files;
            if (!files || files.length === 0) return;
            const file = files[0];
            const name = (file.name || '').toLowerCase();
            if (name.endsWith('.ofx') || name.endsWith('.qfx')) {
                // Trigger the OFX import path
                const dt = new DataTransfer();
                dt.items.add(file);
                if (ofxInput) {
                    ofxInput.files = dt.files;
                    ofxInput.dispatchEvent(new Event('change', { bubbles: true }));
                }
            } else if (name.endsWith('.csv')) {
                // Sniff the CSV format and route to the right importer;
                // unknown layouts open the column mapper.
                file.text().then((text) => {
                    const format = this.detectCsvFormat(text);
                    const fileName = file.name || 'CSV import';
                    if (format === 'robinhood') {
                        return this.importRobinhoodCsvContent(text, { fileName });
                    }
                    if (format === 'schwab') {
                        return this.importSchwabCsvContent(text, { fileName });
                    }
                    this.openCsvColumnMapper(text, { fileName });
                    return undefined;
                }).catch((error: unknown) => {
                    console.error('CSV import error:', error);
                    const message = error instanceof Error ? error.message : 'Unknown error';
                    this.showNotification(`Failed to import CSV: ${message}`, 'error');
                    this.appendImportLog({
                        type: 'error',
                        message: `Failed to import ${file.name || 'CSV file'}: ${message}`,
                        timestamp: new Date()
                    });
                }).finally(() => {
                    this.hideLoadingIndicator();
                });
            } else {
                this.showNotification('Unsupported file type. Please use OFX, QFX, or CSV files.', 'error');
            }
        });
    }

    this.renderImportSummary();
    this.refreshImportMergeList();
    this.importControlsInitialized = true;
}

export async function handleOfxFileSelection(this: ImportControlsContext, event: Event) {
    const input = event?.target as HTMLInputElement | null;
    if (!input || !input.files || input.files.length === 0) {
        return;
    }

    const [file] = input.files;
    input.value = '';

    if (!file) {
        return;
    }

    try {
        this.showLoadingIndicator('Importing OFX...');
        await this.importOfxFile(file, { fileName: file.name || 'OFX import' });
    } catch (error) {
        console.error('OFX import error:', error);
        const message = error instanceof Error ? error.message : 'Unknown error';
        this.showNotification(`Failed to import OFX: ${message}`, 'error');
        this.appendImportLog({
            type: 'error',
            message: `Failed to import ${file.name || 'OFX file'}: ${message}`,
            timestamp: new Date()
        });
    } finally {
        this.hideLoadingIndicator();
    }
}

export async function importOfxFile(this: ImportControlsContext, file: File, context: ImportContext = {}) {
    if (!file) {
        throw new Error('No file selected.');
    }

    const text = await file.text();
    await this.importOfxContent(text, { ...context, fileSize: file.size || 0 });
}

export async function importOfxContent(this: ImportControlsContext, raw: string, context: ImportContext = {}) {
    const batchId = context.batchId || `OFX-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const importContext = { ...context, batchId };
    const parsed = this.parseOfx(raw);
    const importResult = this.buildOfxImportPayload(parsed, importContext);
    this.applyOfxImportResult(importResult, importContext);
}

export async function importRobinhoodCsvFile(this: ImportControlsContext, file: File, context: ImportContext = {}) {
    if (!file) {
        throw new Error('No file selected.');
    }

    this.showLoadingIndicator('Importing Robinhood CSV...');
    const text = await file.text();
    await this.importRobinhoodCsvContent(text, { ...context, fileSize: file.size || 0 });
}

export async function importRobinhoodCsvContent(this: ImportControlsContext, raw: string, context: ImportContext = {}) {
    const batchId = context.batchId || `RH-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const importContext = { ...context, batchId };
    const parsed = this.parseRobinhoodCsv(raw);
    const importResult = this.buildRobinhoodImportPayload(parsed, importContext);
    this.applyRobinhoodImportResult(importResult, importContext);
}

export function setupTradesMergeControls(this: ImportControlsContext) {
    const panel = document.getElementById('trades-merge-panel');
    if (!panel) {
        return;
    }

    if (!this.tradesMergeInitialized) {
        const mergeButton = document.getElementById('trades-merge-btn');
        if (mergeButton) {
            mergeButton.addEventListener('click', (event) => {
                event.preventDefault();
                this.mergeSelectedTradesFromList();
            });
        }

        const selectAll = document.getElementById('trades-select-all') as HTMLInputElement | null;
        if (selectAll) {
            selectAll.addEventListener('change', (event) => {
                this.handleSelectAllTrades(Boolean((event.target as HTMLInputElement).checked));
            });
        }

        const toggleButton = document.getElementById('trades-merge-toggle');
        if (toggleButton) {
            toggleButton.addEventListener('click', (event) => {
                event.preventDefault();
                this.toggleTradesMergePanel();
            });
        }

        panel.classList.add('is-collapsed');
        panel.setAttribute('aria-hidden', 'true');
        this.tradesMergePanelOpen = false;
        this.tradesMergeInitialized = true;
    }

    this.updateTradesMergeToggleLabel();
    this.updateMergeColumnVisibility();
    this.syncSelectAllCheckbox();
    this.refreshTradesMergePanelContents();
}

export function toggleTradesMergePanel(this: ImportControlsContext, forceOpen: boolean | null = null) {
    const targetState = typeof forceOpen === 'boolean'
        ? forceOpen
        : !this.tradesMergePanelOpen;

    this.tradesMergePanelOpen = targetState;

    const panel = document.getElementById('trades-merge-panel');
    if (panel) {
        panel.classList.toggle('is-collapsed', !targetState);
        panel.setAttribute('aria-hidden', String(!targetState));
    }

    this.updateTradesMergeToggleLabel();
    this.updateMergeColumnVisibility();
    this.syncSelectAllCheckbox();
    this.refreshTradesMergePanelContents();
}

export function updateTradesMergeToggleLabel(this: ImportControlsContext) {
    const toggleButton = document.getElementById('trades-merge-toggle');
    if (!toggleButton) {
        return;
    }

    const expanded = Boolean(this.tradesMergePanelOpen);
    toggleButton.textContent = expanded ? 'Hide Merge Trades' : 'Merge Trades';
    toggleButton.setAttribute('aria-expanded', String(expanded));
    toggleButton.classList.toggle('is-active', expanded);
}

export function updateMergeColumnVisibility(this: ImportControlsContext) {
    const hidden = !this.tradesMergePanelOpen;
    const headerCell = document.querySelector('.trade-select-header');
    if (headerCell) {
        headerCell.classList.toggle('is-hidden', hidden);
        headerCell.setAttribute('aria-hidden', String(hidden));
    }

    const selectAll = document.getElementById('trades-select-all') as HTMLInputElement | null;
    if (selectAll) {
        if (hidden) {
            selectAll.checked = false;
            selectAll.indeterminate = false;
        }
        selectAll.disabled = hidden;
    }

    document.querySelectorAll('.trade-select-cell').forEach((cell) => {
        cell.classList.toggle('is-hidden', hidden);
    });

    document.querySelectorAll('.trade-merge-checkbox').forEach((checkbox) => {
        (checkbox as HTMLInputElement).disabled = hidden;
        (checkbox as HTMLInputElement).tabIndex = hidden ? -1 : 0;
    });

    if (typeof this.updateTradesGridMergeColumnVisibility === 'function') {
        this.updateTradesGridMergeColumnVisibility();
    }
}

export function refreshTradesMergePanelContents(this: ImportControlsContext) {
    const summary = document.getElementById('trades-merge-summary');
    const groupsContainer = document.getElementById('trades-merge-groups');
    const mergeButton = document.getElementById('trades-merge-btn');

    if (!this.tradesMergePanelOpen) {
        if (summary) {
            summary.textContent = 'Select "Merge Trades" to analyze possible combinations grouped by ticker.';
        }
        if (groupsContainer) {
            groupsContainer.innerHTML = '<p class="trades-merge-groups__empty">Enable the merge panel to review grouped trades.</p>';
        }
    if (mergeButton) {
        (mergeButton as HTMLButtonElement).disabled = true;
        mergeButton.textContent = 'Merge Selected Trades';
        (mergeButton as HTMLButtonElement).title = 'Enable the merge panel to review trade combinations.';
        }
        return;
    }

    if (mergeButton) {
        mergeButton.title = 'Merge selected trades that share a ticker.';
    }

    this.renderTradeMergeSelectionSummary();
    this.renderTradeMergeGroups(this.currentFilteredTrades);
    this.updateTradesMergeButtonState();
}

export function updateImportSummary(this: ImportControlsContext, details: ImportSummaryDetails = {}) {
    const timestamp = details.timestamp instanceof Date
        ? details.timestamp
        : new Date(details.timestamp || Date.now());

    const summary: ImportSummary = {
        timestamp,
        fileName: details.fileName || 'Broker import',
        batchId: details.batchId || null,
        stats: { ...(details.stats || {}) },
        reviewTradeIds: Array.isArray(details.reviewTradeIds)
            ? details.reviewTradeIds.slice()
            : [],
        mergedTrades: Number.isFinite(details.mergedTrades) ? Number(details.mergedTrades) : 0
    };

    this.importSummary = summary;
    this.importMergeSelection.clear();
}

export function countImportReviewTrades(this: ImportControlsContext, batchId: string | null = null) {
    return this.trades.filter((trade) => {
        if (!trade?.importReview) {
            return false;
        }
        if (batchId && trade.importBatchId !== batchId) {
            return false;
        }
        return true;
    }).length;
}

export function getImportReviewTrades(this: ImportControlsContext) {
    return this.trades
        .filter((trade) => trade?.importReview)
        .slice()
        .sort((a, b) => {
            const aDate = new Date(a.openedDate || a.entryDate || 0).getTime();
            const bDate = new Date(b.openedDate || b.entryDate || 0).getTime();
            return bDate - aDate;
        });
}

export function syncTradeSelectionCheckboxes(this: ImportControlsContext) {
    document.querySelectorAll<HTMLInputElement>('.trade-merge-checkbox').forEach((checkbox) => {
        const id = (checkbox as HTMLElement).dataset.tradeId;
        checkbox.checked = !!id && hasTradeSelection(this, id);
    });
    if (typeof this.refreshTradesGridSelectionState === 'function') {
        this.refreshTradesGridSelectionState();
    }
    this.syncSelectAllCheckbox();
}

export function syncSelectAllCheckbox(this: ImportControlsContext) {
    const selectAll = document.getElementById('trades-select-all') as HTMLInputElement | null;
    if (!selectAll) {
        return;
    }

    const visibleTrades = getSelectableVisibleTrades(this);
    const mergeEnabled = this.tradesMergePanelOpen && visibleTrades.length;

    if (!mergeEnabled) {
        selectAll.checked = false;
        selectAll.indeterminate = false;
        selectAll.disabled = true;
        return;
    }

    selectAll.disabled = false;

    const selectedVisible = visibleTrades.filter((trade) => hasTradeSelection(this, trade.id)).length;

    if (selectedVisible === 0) {
        selectAll.checked = false;
        selectAll.indeterminate = false;
    } else if (selectedVisible === visibleTrades.length) {
        selectAll.checked = true;
        selectAll.indeterminate = false;
    } else {
        selectAll.checked = false;
        selectAll.indeterminate = true;
    }
}

export function handleSelectAllTrades(this: ImportControlsContext, checked: boolean) {
    if (!this.tradesMergePanelOpen) {
        return;
    }

    const visibleTrades = getSelectableVisibleTrades(this);
    if (!visibleTrades.length) {
        return;
    }

    visibleTrades.forEach((trade) => {
        const id = trade.id;
        if (checked) {
            this.tradeMergeSelection.add(id);
        } else {
            removeTradeSelection(this, id);
        }
    });

    this.syncTradeSelectionCheckboxes();
    this.syncSelectAllCheckbox();
    this.refreshTradesMergePanelContents();
}

export function approveImportReviewTrade(this: ImportControlsContext, id: string) {
    const index = this.trades.findIndex((trade) => trade.id === id);
    if (index === -1) {
        this.showNotification('Trade not found.', 'error');
        return;
    }
    this.trades[index] = this.enrichTradeData({ ...this.trades[index], importReview: false });
    this.importMergeSelection.delete(id);
    if (this.importSummary && Array.isArray(this.importSummary.reviewTradeIds)) {
        this.importSummary.reviewTradeIds = this.importSummary.reviewTradeIds.filter((rid) => rid !== id);
    }
    this.saveToStorage({ fileName: this.currentFileName });
    this.markUnsavedChanges();
    this.updateDashboard();
    this.renderImportSummary();
    this.refreshImportMergeList();
    this.appendImportLog({ type: 'success', message: `Trade ${id} approved and added to portfolio.`, timestamp: new Date() });
}

export function discardImportReviewTrade(this: ImportControlsContext, id: string) {
    const trade = this.trades.find((t) => t.id === id);
    if (!trade) {
        this.showNotification('Trade not found.', 'error');
        return;
    }
    this.trades = this.trades.filter((t) => t.id !== id);
    this.importMergeSelection.delete(id);
    this.tradeMergeSelection.delete(id);
    if (this.importSummary && Array.isArray(this.importSummary.reviewTradeIds)) {
        this.importSummary.reviewTradeIds = this.importSummary.reviewTradeIds.filter((rid) => rid !== id);
    }
    this.saveToStorage({ fileName: this.currentFileName });
    this.markUnsavedChanges();
    this.updateDashboard();
    this.renderImportSummary();
    this.refreshImportMergeList();
    const label = trade.ticker ? `${trade.ticker} trade` : `Trade ${id}`;
    this.appendImportLog({ type: 'info', message: `${label} discarded from review queue.`, timestamp: new Date() });
}

export function approveSelectedImportTrades(this: ImportControlsContext) {
    const selectedIds = Array.from(this.importMergeSelection);
    if (!selectedIds.length) {
        this.showNotification('Select at least one trade to approve.', 'info');
        return;
    }
    let approved = 0;
    for (const id of selectedIds) {
        const index = this.trades.findIndex((t) => t.id === id);
        if (index === -1) continue;
        this.trades[index] = this.enrichTradeData({ ...this.trades[index], importReview: false });
        if (this.importSummary && Array.isArray(this.importSummary.reviewTradeIds)) {
            this.importSummary.reviewTradeIds = this.importSummary.reviewTradeIds.filter((rid) => rid !== id);
        }
        approved += 1;
    }
    this.importMergeSelection.clear();
    this.saveToStorage({ fileName: this.currentFileName });
    this.markUnsavedChanges();
    this.updateDashboard();
    this.renderImportSummary();
    this.refreshImportMergeList();
    this.appendImportLog({ type: 'success', message: `${approved} trade${approved === 1 ? '' : 's'} approved and added to portfolio.`, timestamp: new Date() });
    this.showNotification(`${approved} trade${approved === 1 ? '' : 's'} approved.`, 'success');
}

export function discardSelectedImportTrades(this: ImportControlsContext) {
    const selectedIds = Array.from(this.importMergeSelection);
    if (!selectedIds.length) {
        this.showNotification('Select at least one trade to discard.', 'info');
        return;
    }
    const requestedCount = selectedIds.length;
    const removalSet = new Set(selectedIds);
    const discardedCount = this.trades.filter((t) => removalSet.has(t.id)).length;
    const missingCount = requestedCount - discardedCount;
    this.trades = this.trades.filter((t) => !removalSet.has(t.id));
    removalSet.forEach((id) => {
        this.importMergeSelection.delete(id);
        this.tradeMergeSelection.delete(id);
    });
    if (this.importSummary && Array.isArray(this.importSummary.reviewTradeIds)) {
        this.importSummary.reviewTradeIds = this.importSummary.reviewTradeIds.filter((rid) => !removalSet.has(rid));
    }
    this.saveToStorage({ fileName: this.currentFileName });
    this.markUnsavedChanges();
    this.updateDashboard();
    this.renderImportSummary();
    this.refreshImportMergeList();
    const summary = `${discardedCount} trade${discardedCount === 1 ? '' : 's'} discarded`;
    const detail = missingCount > 0 ? ` (${missingCount} no longer in queue).` : '.';
    this.appendImportLog({ type: 'info', message: `${summary} from review queue${detail}`, timestamp: new Date() });
    this.showNotification(`${summary}${detail}`, 'info');
}
