// src/imports/log.js — Wave 7: Import log rendering.
// Uses the .call(this, …) delegation pattern.

import type { ImportLogEntry, ImportSummary } from '@types-gl'
import type { formatNumber } from '@utils/formatting'

interface ImportLogContext {
    importLog: ImportLogEntry[]
    importSummary: ImportSummary | null
    renderImportLog(): void
    countImportReviewTrades(batchId?: string | null): number
    escapeHTML(value: unknown): string
    formatNumber: typeof formatNumber
}

/** A part of the import page is only there when it has something to say. */
export function showSectionOf(element: HTMLElement, isShown: boolean): void {
    const section = element.closest('section');
    if (section) section.hidden = !isShown;
}

export function appendImportLog(this: ImportLogContext, entry: Partial<ImportLogEntry> = {}) {
    const timestamp = entry.timestamp instanceof Date ? entry.timestamp : new Date();
    const type = entry.type || 'info';
    const message = entry.message || '';
    if (!message) {
        return;
    }

    this.importLog = [{ timestamp, type, message }, ...this.importLog].slice(0, 12);
    this.renderImportLog();
}

export function renderImportLog(this: ImportLogContext) {
    const container = document.getElementById('import-log');
    if (!container) {
        return;
    }

    const isEmpty = !Array.isArray(this.importLog) || this.importLog.length === 0;
    showSectionOf(container, !isEmpty);
    if (isEmpty) {
        container.innerHTML = '<p>No imports recorded yet.</p>';
        return;
    }

    const formatter = new Intl.DateTimeFormat('en-US', {
        dateStyle: 'medium',
        timeStyle: 'short'
    });

    container.innerHTML = this.importLog.map((entry) => {
        const timeLabel = formatter.format(entry.timestamp);
        const statusLabel = entry.type === 'error' ? 'Error' : entry.type === 'success' ? 'Success' : 'Info';
        return `<div class="import-log__entry"><strong>${statusLabel} · ${timeLabel}</strong><span>${this.escapeHTML(entry.message)}</span></div>`;
    }).join('');
}

export function renderImportSummary(this: ImportLogContext) {
    const container = document.getElementById('import-summary');
    if (!container) {
        return;
    }

    showSectionOf(container, Boolean(this.importSummary));
    if (!this.importSummary) {
        container.innerHTML = '<p class="import-summary__empty">Import a broker file to see how many trades and legs were created.</p>';
        return;
    }

    const summary = this.importSummary;
    const { stats, fileName, timestamp } = summary;
    const dateFormatter = new Intl.DateTimeFormat('en-US', {
        dateStyle: 'medium',
        timeStyle: 'short'
    });
    const timestampLabel = Number.isNaN(timestamp.getTime()) ? '—' : dateFormatter.format(timestamp);

    const legsImported = (stats.legsAddedToNewTrades || 0) + (stats.legsAddedToUpdates || 0);
    const reviewThisBatch = this.countImportReviewTrades(summary.batchId);
    const reviewAll = this.countImportReviewTrades();

    const metrics = [
        { label: 'Transactions processed', value: stats.totalTransactions ?? 0 },
        { label: 'Trades created', value: stats.totalTradesCreated ?? ((stats.tradesCreated || 0) + (stats.reviewTradesCreated || 0)) },
        { label: 'Trades updated', value: stats.tradesUpdated ?? 0 },
        { label: summary.batchId ? 'Review trades (this import)' : 'Review trades pending', value: reviewThisBatch },
        { label: 'Legs imported', value: legsImported },
        { label: 'Duplicate legs skipped', value: stats.duplicateLegs ?? 0 }
    ];

    if ((summary.mergedTrades || 0) > 0) {
        metrics.push({ label: 'Manual merges', value: summary.mergedTrades });
    }

    if (summary.batchId && reviewAll > reviewThisBatch) {
        metrics.push({ label: 'Review trades (all)', value: reviewAll });
    }

    container.innerHTML = `
        <div class="import-summary__meta">
            <span title="Imported file">${this.escapeHTML(fileName)}</span>
            <span title="Imported at">${this.escapeHTML(timestampLabel)}</span>
        </div>
        <div class="import-summary__grid">
            ${metrics.map((metric) => `
                <div class="import-summary__item">
                    <span class="import-summary__value">${this.escapeHTML(this.formatNumber(metric.value, { decimals: 0, useGrouping: true }))}</span>
                    <span class="import-summary__label">${this.escapeHTML(metric.label)}</span>
                </div>
            `).join('')}
        </div>
    `;
}
