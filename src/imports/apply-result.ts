// Puts the outcome of an import into the journal and tells the user about it. Shared by all file types.

import type { EnrichedTrade, ImportContext, ImportLogEntry, ImportResult, ImportSummaryDetails, ToastVariant } from '@types-gl'

export interface ApplyImportContext {
    trades: EnrichedTrade[]
    composeImportNotes(context: ImportContext, options?: { legCount?: number; note?: string }): string
    enrichTradeData(trade: Record<string, unknown>): EnrichedTrade
    saveToStorage(): void
    markUnsavedChanges(): void
    updateDashboard(): void
    updateImportSummary(details: ImportSummaryDetails): void
    renderImportSummary(): void
    refreshImportMergeList(): void
    appendImportLog(entry: Partial<ImportLogEntry>): void
    showNotification(message: string, type?: ToastVariant): void
}

/** What the user reads. `summary` is for example "2 new trades, 1 trade updated". */
export interface ImportMessages {
    /** Added to the notes of a trade that got new legs. */
    updateNote: string
    done(summary: string): string
    doneLog(summary: string): string
    nothingNew: string
    nothingNewLog: string
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function applyImportResult(app: ApplyImportContext, result: ImportResult, context: ImportContext, fileName: string, messages: ImportMessages): void {
    const { newTrades, updates, stats, batchId, reviewTradeIds } = result;

    app.trades.forEach((trade, index) => {
        const legs = updates.get(trade.id);
        if (!legs) return;
        const note = app.composeImportNotes(context, { legCount: legs.length, note: messages.updateNote });
        app.trades[index] = app.enrichTradeData({
            ...trade,
            legs: [...trade.legs, ...legs],
            notes: trade.notes ? `${trade.notes}\n${note}` : note
        });
    });
    newTrades.forEach((trade) => app.trades.push(app.enrichTradeData(trade)));

    const summary = [
        newTrades.length ? count(newTrades.length, 'new trade', 'new trades') : '',
        updates.size ? count(updates.size, 'trade updated', 'trades updated') : ''
    ].filter(Boolean).join(', ');

    if (summary) {
        app.saveToStorage();
        app.markUnsavedChanges();
        app.updateDashboard();
        app.showNotification(messages.done(summary), 'success');
        app.appendImportLog({ type: 'success', message: messages.doneLog(summary), timestamp: new Date() });
    } else {
        app.showNotification(messages.nothingNew, 'info');
        app.appendImportLog({ type: 'info', message: messages.nothingNewLog, timestamp: new Date() });
    }

    app.updateImportSummary({ fileName, batchId, stats, reviewTradeIds });
    app.renderImportSummary();
    app.refreshImportMergeList();
}
