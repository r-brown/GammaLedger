// Trades read by the AI from a screenshot: preparing the image, checking the answer, and the review form.

import type { DraftLegExtraction } from './draft-leg-extraction.js'
import { describeLLMError, type LLMProvider } from '../integrations/llm/types.js'
import type { ConsentRequirement } from '../core/consent.js'
import type { ToastVariant } from '@types-gl/common'
import type { AIAgent } from './chat'
import { todayISO } from '@utils/dates'

interface ScreenshotImportContext {
    aiAgent: AIAgent | null
    aiChatPendingRequest: boolean | Promise<unknown> | null
    aiDraftImport: AIDraftImportState | null
    trades: Record<string, unknown>[]
    appendAIChatMessage(sender: string, text: string, options?: Record<string, unknown>): string | null
    hasAICoachConsent(requirement?: ConsentRequirement): boolean
    promptAICoachConsent(nextAction?: (() => void) | null, requirement?: ConsentRequirement): boolean
    toggleAIChat(forceOpen?: boolean | null): void
    getActiveLLMProvider(): LLMProvider
    handleAIChatImageFile(file: File): Promise<void>
    extractAIDraftLegsFromScreenshot(): Promise<void>
    clearAIDraftImport(): void
    renderAIDraftImport(): void
    importAIDraftTrades(): void
    showView(viewName: string): void
    inferStrategyFromLegs?(legs?: unknown[]): string
    normalizeLegOrderType(orderType: unknown): string
    normalizeLegType(type: unknown): string
    getDefaultMultiplierForLegType(legType: string, underlyingType?: string): number
    showNotification(msg: string, type: ToastVariant): void
    escapeHTML(value: unknown): string
    enrichTradeData(trade: Record<string, unknown>): Record<string, unknown>
    saveToStorage(metadata?: Record<string, unknown>): void
    markUnsavedChanges(): void
    updateDashboard(): void
    updateImportSummary(details: Record<string, unknown>): void
    appendImportLog(entry?: Record<string, unknown>): void
    refreshImportMergeList(): void
    renderImportSummary(): void
}

interface PreparedScreenshotImage {
    mimeType: string
    data: string
    dataUrl: string
    width: number | null
    height: number | null
    sizeBytes: number
    wasResized: boolean
}

export interface AIDraftImportState {
    status: 'empty' | 'ready' | 'extracting' | 'review' | 'error'
    fileName: string
    image: PreparedScreenshotImage | null
    extraction: DraftLegExtraction | null
    error: string | null
}

interface SanitizedDraftRow {
    underlying: string
    orderType: string
    type: string
    quantity: number | ''
    executionDate: string
    expirationDate: string
    strike: number | ''
    premium: number | ''
    fees: number | ''
    confidence: number
    fieldConfidence: Record<string, number>
    needsUserReview: boolean
    warnings: string[]
    rawText: string
}

const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;

const MAX_SCREENSHOT_DIMENSION = 1600;

const SUPPORTED_SCREENSHOT_TYPES = new Set([
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/heic',
    'image/heif'
]);

function dataUrlToBase64(dataUrl: string): string {
    const commaIndex = dataUrl.indexOf(',');
    return commaIndex === -1 ? dataUrl : dataUrl.slice(commaIndex + 1);
}

function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('Could not read screenshot.'));
        reader.readAsDataURL(blob);
    });
}

async function blobToImageDimensions(blob: Blob): Promise<{ width: number | null; height: number | null }> {
    try {
        const bitmap = await createImageBitmap(blob);
        const dimensions = { width: bitmap.width, height: bitmap.height };
        bitmap.close?.();
        return dimensions;
    } catch (_error) {
        return { width: null, height: null };
    }
}

async function preprocessScreenshotFile(file: File): Promise<PreparedScreenshotImage> {
    const mimeType = (file.type || '').toLowerCase();
    if (!SUPPORTED_SCREENSHOT_TYPES.has(mimeType)) {
        throw new Error('Use a PNG, JPEG, WebP, HEIC, or HEIF screenshot.');
    }
    if (file.size > MAX_SCREENSHOT_BYTES) {
        throw new Error('Screenshot is larger than 10 MB. Crop or compress it before sending it to the AI provider.');
    }

    try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, MAX_SCREENSHOT_DIMENSION / Math.max(bitmap.width, bitmap.height));
        const targetWidth = Math.max(1, Math.round(bitmap.width * scale));
        const targetHeight = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            throw new Error('Could not prepare screenshot canvas.');
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
        bitmap.close?.();

        const outputType = mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
                value => value ? resolve(value) : reject(new Error('Could not encode screenshot.')),
                outputType,
                outputType === 'image/jpeg' ? 0.92 : undefined
            );
        });
        const dataUrl = await blobToDataUrl(blob);
        return {
            mimeType: outputType,
            data: dataUrlToBase64(dataUrl),
            dataUrl,
            width: targetWidth,
            height: targetHeight,
            sizeBytes: blob.size,
            wasResized: scale < 1
        };
    } catch (_error) {
        // OpenRouter takes PNG, JPEG, WebP and GIF, so a HEIC photo only works where the browser can convert it.
        if (mimeType === 'image/heic' || mimeType === 'image/heif') {
            throw new Error('This browser cannot open HEIC photos. Save the picture as PNG or JPEG and attach that.');
        }
        const dataUrl = await blobToDataUrl(file);
        const dimensions = await blobToImageDimensions(file);
        return {
            mimeType,
            data: dataUrlToBase64(dataUrl),
            dataUrl,
            width: dimensions.width,
            height: dimensions.height,
            sizeBytes: file.size,
            wasResized: false
        };
    }
}

function numberOrEmpty(value: unknown): number | '' {
    if (value === null || value === undefined || value === '') {
        return '';
    }
    // Of two kinds of separator the last one is the decimal mark; "1,234" groups thousands, "2,35" does not.
    let text = String(value).replace(/[$\s]/g, '');
    if (/^-?\d{1,3}(,\d{3})+$/.test(text) || text.lastIndexOf('.') > text.lastIndexOf(',')) {
        text = text.replace(/,/g, '');
    } else if (text.includes(',')) {
        text = text.replace(/\./g, '').replace(',', '.');
    }
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : '';
}

function textOrEmpty(value: unknown): string {
    return value === null || value === undefined ? '' : String(value).trim();
}

function isoDateOrEmpty(value: unknown): string {
    const text = textOrEmpty(value);
    if (!text) {
        return '';
    }
    const isoDay = /^\d{4}-\d{2}-\d{2}(?=$|T)/.exec(text);
    if (isoDay) {
        return isoDay[0];
    }
    // Other forms are read in local time, so the day must come from local time as well.
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

function normalizeDraftOptionAction(value: unknown): string {
    const text = textOrEmpty(value).toUpperCase();
    const aliases: Record<string, string> = {
        BTO: 'BTO',
        STO: 'STO',
        BTC: 'BTC',
        STC: 'STC'
    };
    return aliases[text] || '';
}

function normalizeDraftStockAction(value: unknown): string {
    const text = textOrEmpty(value).toUpperCase();
    if (text === 'BUY') return 'BTO';
    if (text === 'SELL') return 'STC';
    return '';
}

function normalizeDraftType(row: Record<string, unknown>): string {
    const assetType = textOrEmpty(row.assetType).toUpperCase();
    const optionType = textOrEmpty(row.optionType).toUpperCase();
    if (optionType === 'CALL' || optionType === 'PUT') {
        return optionType;
    }
    if (assetType === 'STOCK' || assetType === 'SHARES') {
        return 'STOCK';
    }
    if (assetType === 'CASH') {
        return 'CASH';
    }
    return '';
}

function sanitizeDraftRow(row: Record<string, unknown>): SanitizedDraftRow {
    const warnings = Array.isArray(row.warnings)
        ? row.warnings.filter((warning: unknown): warning is string => typeof warning === 'string' && warning.trim().length > 0)
        : [];
    const type = normalizeDraftType(row);
    const orderType = type === 'STOCK'
        ? normalizeDraftStockAction(row.stockAction)
        : normalizeDraftOptionAction(row.optionAction);
    const confidenceRecord = row.confidence && typeof row.confidence === 'object' && !Array.isArray(row.confidence)
        ? row.confidence as Record<string, unknown>
        : {};
    const confidenceValue = Number(confidenceRecord.row ?? row.confidence);
    const confidence = Number.isFinite(confidenceValue)
        ? Math.min(Math.max(confidenceValue, 0), 1)
        : 0;
    const fieldConfidence = Object.fromEntries(
        Object.entries(confidenceRecord)
            .filter(([, value]) => Number.isFinite(Number(value)))
            .map(([key, value]) => [key, Math.min(Math.max(Number(value), 0), 1)])
    );
    const underlying = textOrEmpty(row.underlying).toUpperCase();
    const lowConfidenceFields = Object.entries(fieldConfidence)
        .filter(([key, value]) => key !== 'row' && value < 0.85)
        .map(([key]) => key);

    if (!underlying) warnings.push('Ticker missing');
    if (!orderType) warnings.push('Action unclear');
    if (!type) warnings.push('Instrument type unclear');
    if (!row.tradeDate) warnings.push('Trade date missing');
    if (lowConfidenceFields.length) warnings.push(`Low confidence fields: ${lowConfidenceFields.join(', ')}`);

    return {
        underlying,
        orderType,
        type,
        quantity: numberOrEmpty(row.quantity),
        executionDate: isoDateOrEmpty(row.tradeDate),
        expirationDate: isoDateOrEmpty(row.expiration),
        strike: numberOrEmpty(row.strike),
        premium: numberOrEmpty(row.price),
        fees: numberOrEmpty(row.fees),
        confidence,
        fieldConfidence,
        needsUserReview: Boolean(row.needsUserReview) || confidence < 0.85 || warnings.length > 0,
        warnings,
        rawText: textOrEmpty(row.rawText)
    };
}

function defaultAIDraftImportState(): AIDraftImportState {
    return {
        status: 'empty',
        fileName: '',
        image: null,
        extraction: null,
        error: null
    };
}

function readDraftRowsFromReview(root: HTMLElement): SanitizedDraftRow[] {
    const rows = Array.from(root.querySelectorAll<HTMLTableRowElement>('tr[data-draft-row]'));
    return rows
        .filter(row => {
            const selected = row.querySelector<HTMLInputElement>('[data-draft-field="selected"]');
            return selected ? selected.checked : true;
        })
        .map(row => {
            const getValue = (field: string): string => {
                const input = row.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-draft-field="${field}"]`);
                return input ? input.value : '';
            };
            const confidence = Number(row.dataset.confidence || '0');
            const warningsText = row.dataset.warnings || '';
            return {
                underlying: getValue('underlying').trim().toUpperCase(),
                orderType: getValue('orderType').trim().toUpperCase(),
                type: getValue('type').trim().toUpperCase(),
                quantity: numberOrEmpty(getValue('quantity')),
                executionDate: isoDateOrEmpty(getValue('executionDate')),
                expirationDate: isoDateOrEmpty(getValue('expirationDate')),
                strike: numberOrEmpty(getValue('strike')),
                premium: numberOrEmpty(getValue('premium')),
                fees: numberOrEmpty(getValue('fees')),
                confidence: Number.isFinite(confidence) ? confidence : 0,
                needsUserReview: row.dataset.needsReview === 'true',
                warnings: warningsText ? warningsText.split('\n').filter(Boolean) : [],
                rawText: row.dataset.rawText || '',
                fieldConfidence: {}
            };
        });
}

function selectHasOption(select: HTMLSelectElement, value: string): boolean {
    return Array.from(select.options).some(option => option.value === value);
}

function inferSingleLegStrategy(rows: SanitizedDraftRow[]): string {
    if (rows.length !== 1) {
        return '';
    }
    const row = rows[0];
    if (row.type === 'PUT' && row.orderType === 'STO') return 'Cash-Secured Put';
    if (row.type === 'PUT' && row.orderType === 'BTO') return 'Long Put';
    if (row.type === 'CALL' && row.orderType === 'BTO') return 'Long Call';
    if (row.type === 'CALL' && row.orderType === 'STO') return 'Short Call';
    if (row.type === 'STOCK') return 'Synthetic Long Stock';
    return '';
}

function resolveDraftStrategy(
    rows: SanitizedDraftRow[],
    legs: Record<string, unknown>[],
    select: HTMLSelectElement,
    inferStrategy?: (legs?: unknown[]) => string
): string {
    const candidates = [
        inferSingleLegStrategy(rows),
        inferStrategy ? inferStrategy(legs) : ''
    ].filter(Boolean);

    for (const candidate of candidates) {
        if (selectHasOption(select, candidate)) {
            return candidate;
        }
    }

    return '';
}

export function setupAIChatDraftImport(this: ScreenshotImportContext): void {
    const attachButton = document.getElementById('ai-chat-attach-image');
    const imageInput = document.getElementById('ai-chat-image-input') as HTMLInputElement | null;
    const panel = document.getElementById('ai-chat-panel');

    if (attachButton && imageInput && attachButton.getAttribute('data-draft-import-ready') !== 'true') {
        attachButton.addEventListener('click', (event) => {
            event.preventDefault();
            imageInput.value = '';
            imageInput.click();
        });

        imageInput.addEventListener('change', (event) => {
            const target = event.target as HTMLInputElement | null;
            const file = target?.files?.[0] || null;
            if (file) {
                void this.handleAIChatImageFile(file);
            }
        });

        attachButton.setAttribute('data-draft-import-ready', 'true');
    }

    if (panel && panel.getAttribute('data-draft-paste-ready') !== 'true') {
        panel.addEventListener('paste', (event: ClipboardEvent) => {
            const items = Array.from(event.clipboardData?.items || []);
            const imageItem = items.find(item => item.type.startsWith('image/'));
            const file = imageItem?.getAsFile() || null;
            if (!file) {
                return;
            }
            event.preventDefault();
            void this.handleAIChatImageFile(file);
        });

        panel.setAttribute('data-draft-paste-ready', 'true');
    }
}

export async function handleAIChatImageFile(this: ScreenshotImportContext, file: File): Promise<void> {
    if (!file) {
        return;
    }

    if (!this.hasAICoachConsent()) {
        this.promptAICoachConsent(() => {
            void this.handleAIChatImageFile(file);
        });
        return;
    }

    this.toggleAIChat(true);
    this.aiDraftImport = {
        status: 'ready',
        fileName: file.name || 'Pasted screenshot',
        image: null,
        extraction: null,
        error: null
    };
    this.renderAIDraftImport();

    try {
        const image = await preprocessScreenshotFile(file);
        this.aiDraftImport = {
            status: 'ready',
            fileName: file.name || 'Pasted screenshot',
            image,
            extraction: null,
            error: null
        };
        this.appendAIChatMessage('user', `Attached broker screenshot: ${file.name || 'pasted image'}`);
    } catch (error) {
        this.aiDraftImport = {
            status: 'error',
            fileName: file.name || 'Pasted screenshot',
            image: null,
            extraction: null,
            error: (error as Error)?.message || 'Could not prepare screenshot.'
        };
    }

    this.renderAIDraftImport();
}

export async function extractAIDraftLegsFromScreenshot(this: ScreenshotImportContext): Promise<void> {
    const state = this.aiDraftImport || defaultAIDraftImportState();
    if (!state.image) {
        this.showNotification('Attach a broker screenshot first.', 'error');
        return;
    }
    if (!this.aiAgent?.extractDraftLegsFromImage) {
        this.showNotification('Screenshot extraction is unavailable.', 'error');
        return;
    }
    if (this.aiChatPendingRequest) {
        return;
    }

    this.aiChatPendingRequest = true;
    this.aiDraftImport = {
        ...state,
        status: 'extracting',
        error: null
    };
    this.renderAIDraftImport();

    try {
        const extraction = await this.aiAgent.extractDraftLegsFromImage({
            mimeType: state.image.mimeType,
            data: state.image.data,
            metadata: {
                source: 'ai_coach_screenshot',
                currentDate: todayISO(new Date()),
                fileName: state.fileName,
                imageWidth: state.image.width,
                imageHeight: state.image.height,
                sizeBytes: state.image.sizeBytes,
                wasResized: state.image.wasResized,
                appContext: 'GammaLedger draft trade leg import'
            }
        });
        this.aiDraftImport = {
            ...state,
            status: 'review',
            extraction,
            error: null
        };
        const count = extraction.detectedRows.length;
        this.appendAIChatMessage('ai', count
            ? `Prepared ${count} draft leg${count === 1 ? '' : 's'} from the screenshot. Review every row before using it.`
            : 'I did not find visible trade rows in that screenshot. Try a tighter crop around the trade log and column headers.');
    } catch (error) {
        this.aiDraftImport = {
            ...state,
            status: 'error',
            extraction: null,
            error: describeLLMError(error, this.getActiveLLMProvider().displayName)
        };
    } finally {
        this.aiChatPendingRequest = false;
        this.renderAIDraftImport();
    }
}

export function clearAIDraftImport(this: ScreenshotImportContext): void {
    this.aiDraftImport = defaultAIDraftImportState();
    this.renderAIDraftImport();
}

export function renderAIDraftImport(this: ScreenshotImportContext): void {
    const container = document.getElementById('ai-draft-import');
    if (!container) {
        return;
    }

    const state = this.aiDraftImport || defaultAIDraftImportState();
    if (state.status === 'empty' || (!state.image && !state.error)) {
        container.classList.add('hidden');
        container.innerHTML = '';
        return;
    }

    container.classList.remove('hidden');
    const image = state.image;
    const metaParts = [
        state.fileName,
        image?.width && image?.height ? `${image.width}×${image.height}` : '',
        image?.wasResized ? 'resized for analysis' : ''
    ].filter(Boolean);
    const rows = Array.isArray(state.extraction?.detectedRows)
        ? state.extraction.detectedRows.map(row => sanitizeDraftRow(row))
        : [];
    const globalWarnings = Array.isArray(state.extraction?.warnings)
        ? state.extraction.warnings.filter((warning: unknown): warning is string => typeof warning === 'string' && warning.trim().length > 0)
        : [];

    const renderRow = (row: SanitizedDraftRow, index: number): string => {
        const confidenceLabel = `${Math.round(row.confidence * 100)}%`;
        const warnings = [
            ...row.warnings,
            row.needsUserReview && row.warnings.length === 0 ? 'Review recommended' : ''
        ].filter(Boolean);
        return `
            <tr data-draft-row="${index}" data-confidence="${row.confidence}" data-needs-review="${row.needsUserReview}" data-warnings="${this.escapeHTML(warnings.join('\n'))}" data-raw-text="${this.escapeHTML(row.rawText)}">
                <td><input type="checkbox" name="draft-${index}-selected" data-draft-field="selected" checked aria-label="Select draft row ${index + 1}"></td>
                <td><input type="text" name="draft-${index}-underlying" data-draft-field="underlying" value="${this.escapeHTML(row.underlying)}" aria-label="Ticker"></td>
                <td>
                    <select name="draft-${index}-orderType" data-draft-field="orderType" aria-label="Action">
                        ${['', 'BTO', 'STO', 'BTC', 'STC'].map(value => `<option value="${value}"${row.orderType === value ? ' selected' : ''}>${value || 'Review'}</option>`).join('')}
                    </select>
                </td>
                <td>
                    <select name="draft-${index}-type" data-draft-field="type" aria-label="Instrument">
                        ${['', 'CALL', 'PUT', 'STOCK', 'CASH'].map(value => `<option value="${value}"${row.type === value ? ' selected' : ''}>${value || 'Review'}</option>`).join('')}
                    </select>
                </td>
                <td><input type="number" name="draft-${index}-quantity" data-draft-field="quantity" min="0" step="1" value="${this.escapeHTML(row.quantity)}" aria-label="Quantity"></td>
                <td><input type="date" name="draft-${index}-executionDate" data-draft-field="executionDate" value="${this.escapeHTML(row.executionDate)}" aria-label="Trade date"></td>
                <td><input type="date" name="draft-${index}-expirationDate" data-draft-field="expirationDate" value="${this.escapeHTML(row.expirationDate)}" aria-label="Expiration"></td>
                <td><input type="number" name="draft-${index}-strike" data-draft-field="strike" step="0.01" value="${this.escapeHTML(row.strike)}" aria-label="Strike"></td>
                <td><input type="number" name="draft-${index}-premium" data-draft-field="premium" step="0.000001" min="0" value="${this.escapeHTML(row.premium)}" aria-label="Price"></td>
                <td><input type="number" name="draft-${index}-fees" data-draft-field="fees" step="0.0000001" value="${this.escapeHTML(row.fees)}" aria-label="Fees"></td>
                <td class="ai-draft-import__confidence">${confidenceLabel}</td>
                <td class="ai-draft-import__row-warning">${this.escapeHTML(warnings.join('; '))}</td>
            </tr>
        `;
    };

    container.innerHTML = `
        <div class="ai-draft-import__header">
            <div>
                <h4 class="ai-draft-import__title">Broker Screenshot Draft</h4>
                <p class="ai-draft-import__meta">${this.escapeHTML(metaParts.join(' · ') || 'Screenshot attached')}</p>
            </div>
            <button type="button" class="btn btn--sm btn--secondary" id="ai-draft-clear">Clear</button>
        </div>
        ${image?.dataUrl ? `<img class="ai-draft-import__preview" src="${this.escapeHTML(image.dataUrl)}" alt="Attached broker screenshot preview">` : ''}
        ${state.error ? `<p class="ai-draft-import__warning">${this.escapeHTML(state.error)}</p>` : ''}
        ${state.status === 'ready' ? '<p class="ai-draft-import__help">Crop around trade rows and column headers before attaching for best results. Account numbers and balances are not needed.</p>' : ''}
        ${state.status === 'extracting' ? '<p class="ai-draft-import__help">Extracting visible trade rows...</p>' : ''}
        ${globalWarnings.length ? `<p class="ai-draft-import__warning">${this.escapeHTML(globalWarnings.join(' '))}</p>` : ''}
        ${rows.length ? `
            <div class="ai-draft-import__table-wrap">
                <table class="ai-draft-import__table">
                    <thead>
                        <tr>
                            <th>Use</th>
                            <th>Ticker</th>
                            <th>Action</th>
                            <th>Type</th>
                            <th>Qty</th>
                            <th>Date</th>
                            <th>Exp.</th>
                            <th>Strike</th>
                            <th>Price</th>
                            <th>Fees</th>
                            <th>Conf.</th>
                            <th>Warnings</th>
                        </tr>
                    </thead>
                    <tbody>${rows.map(renderRow).join('')}</tbody>
                </table>
            </div>
        ` : ''}
        <div class="ai-draft-import__actions">
            ${image && state.status !== 'extracting' ? '<button type="button" class="btn btn--primary btn--sm" id="ai-draft-extract">Extract draft legs</button>' : ''}
            ${rows.length ? '<button type="button" class="btn btn--secondary btn--sm" id="ai-draft-import-trades">Import to Trades</button>' : ''}
        </div>
    `;

    container.querySelector('#ai-draft-clear')?.addEventListener('click', () => this.clearAIDraftImport());
    container.querySelector('#ai-draft-extract')?.addEventListener('click', () => {
        void this.extractAIDraftLegsFromScreenshot();
    });
    container.querySelector('#ai-draft-import-trades')?.addEventListener('click', () => this.importAIDraftTrades());
}

export function importAIDraftTrades(this: ScreenshotImportContext): void {
    const container = document.getElementById('ai-draft-import');
    if (!container) {
        return;
    }
    const rows = readDraftRowsFromReview(container);
    if (!rows.length) {
        this.showNotification('Select at least one draft row to import.', 'error');
        return;
    }

    const today = todayISO(new Date());
    let defaultedDate = 0;
    let defaultedQuantity = 0;
    for (const row of rows) {
        if (!row.executionDate) {
            row.executionDate = today;
            defaultedDate += 1;
        }
        if (row.quantity === '') {
            row.quantity = 1;
            defaultedQuantity += 1;
        }
    }

    const incompleteRows = rows.filter(row => !row.orderType || !row.type);
    if (incompleteRows.length || defaultedDate || defaultedQuantity) {
        const parts: string[] = [];
        if (incompleteRows.length) {
            parts.push(`${incompleteRows.length} row${incompleteRows.length === 1 ? '' : 's'} missing action or type`);
        }
        if (defaultedDate) {
            parts.push(`${defaultedDate} date${defaultedDate === 1 ? '' : 's'} set to today`);
        }
        if (defaultedQuantity) {
            parts.push(`${defaultedQuantity} quantity${defaultedQuantity === 1 ? '' : ' values'} set to 1`);
        }
        this.showNotification(
            `Imported with defaults: ${parts.join(', ')} — review and complete on the Import page.`,
            'info'
        );
    }

    const batchId = `AI-SCREENSHOT-${Date.now()}`;
    const fileName = this.aiDraftImport?.fileName || 'broker screenshot';
    const now = new Date();

    // Group rows by ticker
    const byTicker = new Map<string, SanitizedDraftRow[]>();
    for (const row of rows) {
        const ticker = row.underlying || 'UNKNOWN';
        const group = byTicker.get(ticker) ?? [];
        group.push(row);
        byTicker.set(ticker, group);
    }

    let created = 0;
    const reviewTradeIds: string[] = [];

    for (const [ticker, tickerRows] of byTicker) {
        const legs = tickerRows.map((row, index) => {
            const type = this.normalizeLegType(row.type || 'CALL');
            const quantity = Number(row.quantity) || 1;
            return {
                id: `AI-${batchId}-${ticker}-L${index + 1}`,
                orderType: this.normalizeLegOrderType(row.orderType),
                type,
                quantity,
                multiplier: this.getDefaultMultiplierForLegType(type),
                executionDate: row.executionDate,
                expirationDate: type === 'CALL' || type === 'PUT' ? row.expirationDate : '',
                strike: type === 'CALL' || type === 'PUT' ? (row.strike === '' ? null : Number(row.strike)) : null,
                premium: row.premium === '' ? 0 : Number(row.premium),
                fees: row.fees === '' ? 0 : Number(row.fees),
                importBatchId: batchId,
                importSource: 'AI Screenshot'
            };
        });

        const strategy = this.inferStrategyFromLegs ? this.inferStrategyFromLegs(legs) : 'Import Review';
        const openedDate = tickerRows.reduce((earliest, row) => {
            if (!row.executionDate) return earliest;
            return !earliest || row.executionDate < earliest ? row.executionDate : earliest;
        }, '');
        const warningRows = tickerRows.filter(row => row.needsUserReview || row.warnings.length > 0).length;
        const notes = [
            `AI screenshot draft from ${fileName}.`,
            warningRows ? `${warningRows} row${warningRows === 1 ? '' : 's'} flagged for review.` : 'All rows require manual review before saving.'
        ].join('\n');

        const tradeId = `AI-${batchId}-${ticker}`;
        const trade = this.enrichTradeData({
            id: tradeId,
            ticker,
            strategy,
            status: 'Open',
            underlyingType: 'Stock',
            openedDate,
            closedDate: '',
            expirationDate: '',
            exitReason: '',
            notes,
            legs,
            importBatchId: batchId,
            importReview: true
        });

        this.trades.push(trade);
        reviewTradeIds.push(tradeId);
        created += 1;
    }

    if (!created) {
        this.showNotification('No trades could be created from the selected rows.', 'error');
        return;
    }

    this.saveToStorage({});
    this.markUnsavedChanges();
    this.updateDashboard();

    this.updateImportSummary({
        fileName,
        batchId,
        stats: {
            totalTradesCreated: created,
            tradesUpdated: 0,
            reviewTradesCreated: created,
            totalTransactions: rows.length,
            legsAddedToNewTrades: rows.length,
            duplicateLegs: 0
        },
        reviewTradeIds,
        timestamp: now
    });
    this.renderImportSummary();
    this.refreshImportMergeList();

    const tradeLabel = created === 1 ? '1 trade' : `${created} trades`;
    this.appendImportLog({
        type: 'success',
        message: `AI screenshot import: ${tradeLabel} added for review. Source: ${fileName}.`,
        timestamp: now
    });

    this.showView('import');
    this.toggleAIChat(false);
    this.showNotification(`${tradeLabel} imported for review. Confirm or edit on the Import page.`, 'success');
}

/** @deprecated Use importAIDraftTrades instead */
export function applyAIDraftLegsToTradeForm(this: ScreenshotImportContext): void {
    return importAIDraftTrades.call(this);
}
