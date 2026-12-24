// src/trades/leg-form.ts — Wave 11: Leg form UI helpers.
// Uses the .call(this, …) delegation pattern.

import { LegFormInputSchema, formatZodIssues } from '@core/schema'
import type { ToastVariant } from '@types-gl/common'
import { todayISO } from '@utils/dates'

function escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] as string))
}

/** Options for rows built by addLegFormRow / renderLegForms. */
export interface LegFormRowOptions {
    /**
     * Seed the Fees field from the default-fee setting and keep rescaling it
     * as Quantity changes, until the user edits the fee by hand. Defaults to
     * true for blank rows; scaffolded rows (strategy templates, closing legs)
     * must opt in, and rows rendered from a saved trade must not.
     */
    autoFee?: boolean
}

interface LegFormContext {
    currentView: string
    currentEditingId: string | null | undefined
    finnhub?: { apiKey?: string | null } | null
    normalizeLegType(type: unknown): string
    normalizeUnderlyingType(type: unknown, opts?: { fallback?: string }): string
    normalizeLegOrderType(orderType: unknown): string
    deriveOrderTypeFromActionSide(action: unknown, side: unknown): string
    getSelectedUnderlyingType(opts?: { fallback?: string }): string
    getDefaultMultiplierForLegType(legType: string, underlyingType?: string): number
    syncLegMultiplierVisibility(row: HTMLElement, opts?: { defaultMultiplier?: number | null }): void
    syncLegTypeFieldVisibility(row: HTMLElement): void
    applyUnderlyingTypeToLegMultipliers(opts?: { row?: HTMLElement | null; force?: boolean }): void
    getLegsContainer(): HTMLElement | null
    addLegFormRow(leg?: Record<string, unknown> | null, options?: LegFormRowOptions): HTMLElement | null
    removeLegFormRow(row: HTMLElement): void
    clearLegFormRows(): void
    updateLegRowNumbers(): void
    generateLegId(index?: number): string
    renderLegForms(legs?: unknown[], options?: LegFormRowOptions): void
    createClosingLegFromRow(sourceRow: HTMLElement): void
    collectLegsFromForm(): Record<string, unknown>[] | null
    autoFillUnderlyingPrice(input: HTMLInputElement | null): Promise<void>
    autoFillUnderlyingPricesForLegs(): Promise<void>
    getCurrentPrice(ticker: string, opts?: { forceRefresh?: boolean; scope?: string; priority?: number }): Promise<{ price?: unknown }>
    getDefaultFeeForQuantity(qty: number): number | null
    showNotification(msg: string, type: ToastVariant): void
}

export function getLegsContainer(this: LegFormContext): HTMLElement | null {
    return document.getElementById('trade-legs-container');
}

export function generateLegId(this: LegFormContext, index = 0): string {
    const base = this.currentEditingId || 'NEW';
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).slice(2, 6);
    return `${base}-LEG-${timestamp}-${index}-${random}`;
}

export function clearLegFormRows(this: LegFormContext): void {
    const container = this.getLegsContainer();
    if (container) {
        container.innerHTML = '';
    }
}

export function getSelectedUnderlyingType(
    this: LegFormContext,
    { fallback = 'Stock' }: { fallback?: string } = {}
): string {
    const select = document.getElementById('underlyingType') as HTMLSelectElement | null;
    return this.normalizeUnderlyingType(select?.value, { fallback });
}

export function getDefaultMultiplierForLegType(
    this: LegFormContext,
    legType: string,
    underlyingType = 'Stock'
): number {
    const normalizedLegType = this.normalizeLegType(legType || 'CALL');
    if (normalizedLegType === 'STOCK') {
        return 1;
    }
    // CASH settlement legs use the same multiplier as the option contract they settle
    if (normalizedLegType === 'CASH') {
        return 100;
    }
    const normalizedUnderlying = this.normalizeUnderlyingType(underlyingType, { fallback: 'Stock' });
    if (normalizedUnderlying === 'Stock') {
        return 100;
    }
    if (normalizedUnderlying === 'ETF' || normalizedUnderlying === 'Index' || normalizedUnderlying === 'Future') {
        return 100;
    }
    return 100;
}

export function syncLegMultiplierVisibility(
    this: LegFormContext,
    row: HTMLElement,
    { defaultMultiplier = null }: { defaultMultiplier?: number | null } = {}
): void {
    if (!row) {
        return;
    }

    const multiplierGroup = row.querySelector('[data-leg-group="multiplier"]') as HTMLElement | null;
    const multiplierInput = row.querySelector('[data-leg-field="multiplier"]') as HTMLInputElement | null;
    const toggleButton = row.querySelector('.trade-leg__multiplier-toggle') as HTMLElement | null;
    const typeSelect = row.querySelector('[data-leg-field="type"]') as HTMLSelectElement | null;

    if (!multiplierGroup || !multiplierInput || !toggleButton || !typeSelect) {
        return;
    }

    const underlyingType = this.getSelectedUnderlyingType({ fallback: 'Stock' });
    const normalizedLegType = this.normalizeLegType(typeSelect.value || 'CALL');
    const fallbackMultiplier = Number.isFinite(defaultMultiplier as number)
        ? (defaultMultiplier as number)
        : this.getDefaultMultiplierForLegType(normalizedLegType, underlyingType);

    const value = Number(multiplierInput.value);
    const hasCustomValue = Number.isFinite(value) && value > 0 && value !== fallbackMultiplier;
    const isOpen = row.classList.contains('trade-leg--multiplier-open');

    if (isOpen) {
        multiplierGroup.classList.remove('is-hidden');
        toggleButton.textContent = 'Hide multiplier';
        return;
    }

    multiplierGroup.classList.toggle('is-hidden', !hasCustomValue);
    toggleButton.textContent = hasCustomValue ? 'Hide multiplier' : 'Override multiplier';
}

export function syncLegTypeFieldVisibility(
    this: LegFormContext,
    row: HTMLElement
): void {
    if (!row) {
        return;
    }
    const typeSelect = row.querySelector('[data-leg-field="type"]') as HTMLSelectElement | null;
    if (!typeSelect) {
        return;
    }
    const legType = this.normalizeLegType(typeSelect.value || 'CALL');
    const isCash = legType === 'CASH';
    const isStock = legType === 'STOCK';

    // Strike: hide for CASH and STOCK types
    const strikeGroup = row.querySelector('[data-leg-group="strike-group"]') as HTMLElement | null;
    if (strikeGroup) {
        strikeGroup.classList.toggle('is-hidden', isCash || isStock);
    }

    // Expiration: hide for CASH and STOCK types
    const expirationGroup = row.querySelector('[data-leg-group="expiration-group"]') as HTMLElement | null;
    if (expirationGroup) {
        expirationGroup.classList.toggle('is-hidden', isCash || isStock);
    }

    // Premium label: name what the field asks for on this kind of leg
    const premiumLabel = row.querySelector('[data-leg-label="premium"]') as HTMLElement | null;
    if (premiumLabel) {
        if (isCash) {
            premiumLabel.textContent = 'Settlement Amount (per point)';
        } else {
            premiumLabel.textContent = isStock ? 'Price per share' : 'Premium (per share)';
        }
    }
}

/** A line under the price field, announced with it. One per kind and row. */
function setPriceMessage(row: Element, kind: 'note' | 'error', text: string): HTMLElement | null {
    const input = row.querySelector('[data-leg-field="premium"]') as HTMLInputElement | null;
    if (!input?.parentElement) return null;
    clearPriceMessage(row, kind);
    const message = document.createElement('span');
    message.className = kind === 'error' ? 'form-error' : 'form-help-text';
    message.id = `${input.id}-${kind}`;
    message.textContent = text;
    input.parentElement.appendChild(message);
    if (kind === 'error') input.setAttribute('aria-invalid', 'true');
    describePrice(input, message.id, true);
    return message;
}

function clearPriceMessage(row: Element, kind: 'note' | 'error'): void {
    const input = row.querySelector('[data-leg-field="premium"]') as HTMLInputElement | null;
    if (!input) return;
    input.parentElement?.querySelector(`[id="${input.id}-${kind}"]`)?.remove();
    if (kind === 'error') input.removeAttribute('aria-invalid');
    describePrice(input, `${input.id}-${kind}`, false);
}

function describePrice(input: HTMLInputElement, id: string, present: boolean): void {
    const ids = (input.getAttribute('aria-describedby') || '').split(' ').filter(other => other && other !== id);
    if (present) ids.push(id);
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
}

/** Marks an estimated share price and offers to keep it as the user's own. */
function showEstimatedPrice(row: Element, input: HTMLInputElement): void {
    // Shown but not entered: saved as unpriced unless the user confirms or types.
    input.dataset.inferred = input.value;
    input.classList.add('form-control--estimated');
    const note = setPriceMessage(row, 'note', 'Estimated from the assigned put and recalculated on load. ');
    if (!note) return;
    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'btn btn--sm btn--secondary leg-price-confirm';
    confirm.textContent = 'Use this price';
    note.appendChild(confirm);
    const accept = () => {
        delete input.dataset.inferred;
        input.classList.remove('form-control--estimated');
    };
    confirm.addEventListener('click', () => {
        accept();
        note.textContent = 'This price will be saved with the trade.';
        note.setAttribute('role', 'status');
        input.focus();
    });
    input.addEventListener('input', () => {
        accept();
        clearPriceMessage(row, 'note');
    }, { once: true });
}

export function applyUnderlyingTypeToLegMultipliers(
    this: LegFormContext,
    { row = null, force = false }: { row?: HTMLElement | null; force?: boolean } = {}
): void {
    const container = this.getLegsContainer();
    if (!container) {
        return;
    }

    const rows = row ? [row] : Array.from(container.querySelectorAll('.trade-leg')) as HTMLElement[];
    if (!rows.length) {
        return;
    }

    const underlyingType = this.getSelectedUnderlyingType({ fallback: 'Stock' });

    rows.forEach((legRow) => {
        const typeSelect = legRow.querySelector('[data-leg-field="type"]') as HTMLSelectElement | null;
        const multiplierInput = legRow.querySelector('[data-leg-field="multiplier"]') as HTMLInputElement | null;
        if (!typeSelect || !multiplierInput) {
            return;
        }

        const defaultMultiplier = this.getDefaultMultiplierForLegType(typeSelect.value || 'CALL', underlyingType);
        const currentValue = Number(multiplierInput.value);
        const isOpen = legRow.classList.contains('trade-leg--multiplier-open');

        if (force || !Number.isFinite(currentValue) || currentValue <= 0) {
            multiplierInput.value = String(defaultMultiplier);
        } else if (!isOpen) {
            const shouldReset = currentValue === 0;
            if (shouldReset) {
                multiplierInput.value = String(defaultMultiplier);
            }
        }

        this.syncLegMultiplierVisibility(legRow, { defaultMultiplier });
    });
}

export function renderLegForms(
    this: LegFormContext,
    legs: unknown[] = [],
    options: LegFormRowOptions = {}
): void {
    const container = this.getLegsContainer();
    if (!container) {
        return;
    }

    this.clearLegFormRows();

    if (Array.isArray(legs) && legs.length > 0) {
        (legs as Record<string, unknown>[]).forEach(leg => this.addLegFormRow(leg, options));
    } else {
        this.addLegFormRow(null, options);
    }

    this.updateLegRowNumbers();
    this.applyUnderlyingTypeToLegMultipliers({ force: !Array.isArray(legs) || legs.length === 0 });
}

export async function autoFillUnderlyingPrice(
    this: LegFormContext,
    inputElement: HTMLInputElement | null
): Promise<void> {
    if (!inputElement) {
        return;
    }

    if (this.currentView !== 'add-trade') {
        return;
    }

    const tickerInput = document.getElementById('ticker') as HTMLInputElement | null;
    const ticker = (tickerInput?.value || '').trim().toUpperCase();
    if (!ticker || !this.finnhub?.apiKey) {
        return;
    }

    try {
        const quote = await this.getCurrentPrice(ticker, { scope: 'manual', priority: 0 });
        const price = Number(quote?.price);
        if (Number.isFinite(price) && price > 0 && !inputElement.value) {
            inputElement.value = String(price);
        }
    } catch (_error) {
        // Price autofill is a convenience; leave manual input uninterrupted.
    }
}

export async function autoFillUnderlyingPricesForLegs(this: LegFormContext): Promise<void> {
    if (this.currentView !== 'add-trade') {
        return;
    }

    const tickerInput = document.getElementById('ticker') as HTMLInputElement | null;
    const ticker = (tickerInput?.value || '').trim().toUpperCase();
    const container = document.getElementById('add-trade-view') || document;
    if (!container) {
        return;
    }

    const emptyInputs = Array.from(container.querySelectorAll<HTMLInputElement>('[data-leg-field="underlyingPrice"]'))
        .filter(input => !input.value);

    if (emptyInputs.length === 0) {
        return;
    }

    try {
        const quote = await this.getCurrentPrice(ticker, { scope: 'manual', priority: 0 });
        const price = Number(quote?.price);
        if (Number.isFinite(price) && price > 0) {
            emptyInputs.forEach(input => {
                if (!input.value) {
                    input.value = String(price);
                }
            });
        }
    } catch (_error) {
        // Price autofill is a convenience; leave manual input uninterrupted.
    }
}

export function addLegFormRow(
    this: LegFormContext,
    leg: Record<string, unknown> | null = null,
    options: LegFormRowOptions = {}
): HTMLElement | null {
    const container = this.getLegsContainer();
    if (!container) {
        return null;
    }

    const row = document.createElement('div');
    row.className = 'trade-leg';

    const existingRows = container.querySelectorAll('.trade-leg').length;
    const legId = (leg?.id as string) || this.generateLegId(existingRows);
    row.dataset.legId = legId;
    if (typeof leg?.executionTimestamp === 'string' && leg.executionTimestamp) {
        row.dataset.executionTimestamp = leg.executionTimestamp;
    }
    if (typeof leg?.brokerTimeZone === 'string' && leg.brokerTimeZone) {
        row.dataset.brokerTimeZone = leg.brokerTimeZone;
    }
    if (leg?.isAssignment === true) {
        row.dataset.isAssignment = 'true';
    }
    if (typeof leg?.importSource === 'string' && leg.importSource) {
        row.dataset.importSource = leg.importSource;
    }
    const eid = escapeHtml(legId);

    row.innerHTML = `
        <div class="trade-leg__header">
            <span class="trade-leg__title" data-leg-label></span>
            <div class="trade-leg__actions">
                <button type="button" class="btn btn--sm btn--accent trade-leg__close" title="Create a closing leg with pre-filled data">Close Leg</button>
                <button type="button" class="btn btn--sm btn--secondary trade-leg__remove">Remove Leg</button>
            </div>
        </div>
        <div class="form-row">
            <div class="form-group">
                <label class="form-label" for="leg-${eid}-orderType">Action</label>
                <select id="leg-${eid}-orderType" class="form-control" name="leg-${eid}-orderType" data-leg-field="orderType">
                    <option value="BTO">BTO (Buy to Open)</option>
                    <option value="STO">STO (Sell to Open)</option>
                    <option value="BTC">BTC (Buy to Close)</option>
                    <option value="STC">STC (Sell to Close)</option>
                </select>
            </div>
        </div>
        <div class="form-row">
            <div class="form-group">
                <label class="form-label" for="leg-${eid}-type">Instrument</label>
                <select id="leg-${eid}-type" class="form-control" name="leg-${eid}-type" data-leg-field="type">
                    <option value="CALL">Call</option>
                    <option value="PUT">Put</option>
                    <option value="STOCK">Stock</option>
                    <option value="CASH">Cash Settlement</option>
                </select>
            </div>
            <div class="form-group">
                <label class="form-label" for="leg-${eid}-quantity">Quantity</label>
                <input id="leg-${eid}-quantity" type="number" class="form-control" name="leg-${eid}-quantity" data-leg-field="quantity" min="0" step="1">
            </div>
        </div>
        <div class="form-row">
            <div class="form-group">
                <label class="form-label" for="leg-${eid}-executionDate">Entry Date</label>
                <input id="leg-${eid}-executionDate" type="date" class="form-control" name="leg-${eid}-executionDate" data-leg-field="executionDate">
            </div>
            <div class="form-group" data-leg-group="expiration-group">
                <label class="form-label" for="leg-${eid}-expirationDate">Expiration Date</label>
                <input id="leg-${eid}-expirationDate" type="date" class="form-control" name="leg-${eid}-expirationDate" data-leg-field="expirationDate">
            </div>
        </div>
        <div class="form-row">
            <div class="form-group" data-leg-group="strike-group">
                <label class="form-label" for="leg-${eid}-strike">Strike</label>
                <input id="leg-${eid}-strike" type="number" class="form-control" name="leg-${eid}-strike" data-leg-field="strike" step="0.01">
            </div>
            <div class="form-group">
                <label class="form-label" for="leg-${eid}-premium" data-leg-label="premium">Premium (per share)</label>
                <input id="leg-${eid}-premium" type="number" class="form-control" name="leg-${eid}-premium" data-leg-field="premium" step="0.000001" min="0">
            </div>
        </div>
        <div class="form-row">
            <div class="form-group">
                <label class="form-label" for="leg-${eid}-fees">Fees</label>
                <input id="leg-${eid}-fees" type="number" class="form-control" name="leg-${eid}-fees" data-leg-field="fees" step="0.0000001">
            </div>
            <div class="form-group is-hidden" data-leg-group="multiplier">
                <label class="form-label" for="leg-${eid}-multiplier">Multiplier</label>
                <input id="leg-${eid}-multiplier" type="number" class="form-control" name="leg-${eid}-multiplier" data-leg-field="multiplier" step="1" min="1">
                <span class="form-help-text">Used to scale option premiums (100 for standard contracts, 1 for stock).</span>
            </div>
        </div>
        <div class="form-row trade-leg__multiplier-row">
            <div class="form-group">
                <button type="button" class="btn btn--sm btn--secondary trade-leg__multiplier-toggle">Override multiplier</button>
                <span class="form-help-text">Hidden by default - standard contracts use 100, stock legs use 1.</span>
            </div>
        </div>
        <div class="form-row">
            <div class="form-group">
                <label class="form-label" for="leg-${eid}-underlyingPrice">Entry Underlying Price</label>
                <input id="leg-${eid}-underlyingPrice" type="number" class="form-control" name="leg-${eid}-underlyingPrice" data-leg-field="underlyingPrice" step="0.0000001" min="0">
            </div>
        </div>
    `;

    const orderTypeSelect = row.querySelector('[data-leg-field="orderType"]') as HTMLSelectElement | null;
    const normalizedOrderType = this.normalizeLegOrderType(
        (leg?.orderType as string) ||
        (leg?.tradeType as string) ||
        (leg?.order as string) ||
        this.deriveOrderTypeFromActionSide(leg?.action, leg?.side)
    );
    if (orderTypeSelect) {
        orderTypeSelect.value = normalizedOrderType;
    }

    const typeSelect = row.querySelector('[data-leg-field="type"]') as HTMLSelectElement | null;
    const normalizedType = this.normalizeLegType((leg?.type as string) || 'CALL');
    if (typeSelect) {
        typeSelect.value = normalizedType;
        typeSelect.addEventListener('change', () => {
            this.applyUnderlyingTypeToLegMultipliers({ row, force: true });
            this.syncLegTypeFieldVisibility(row);
            // Strike/expiration are hidden for share-like legs, so clear them on
            // the switch too. A strike typed before the change would otherwise be
            // persisted on a stock leg and later read as its per-share cost.
            const switchedType = this.normalizeLegType(typeSelect.value || 'CALL');
            if (switchedType === 'STOCK' || switchedType === 'CASH') {
                const strikeField = row.querySelector('[data-leg-field="strike"]') as HTMLInputElement | null;
                if (strikeField) {
                    strikeField.value = '';
                }
                const expirationField = row.querySelector('[data-leg-field="expirationDate"]') as HTMLInputElement | null;
                if (expirationField) {
                    expirationField.value = '';
                }
            }
            // Assigned shares are bought at the put strike. Prefill it only when
            // the form holds exactly one short-put strike; otherwise leave it to
            // the user (the form refuses a share leg without a price).
            const premiumField = row.querySelector('[data-leg-field="premium"]') as HTMLInputElement | null;
            const orderField = row.querySelector('[data-leg-field="orderType"]') as HTMLSelectElement | null;
            if (switchedType === 'STOCK' && premiumField && !premiumField.value
                && this.normalizeLegOrderType(orderField?.value || 'BTO') === 'BTO') {
                const container = row.parentElement;
                const putStrikes = new Set<number>();
                container?.querySelectorAll('.trade-leg').forEach((other) => {
                    if (other === row) return;
                    const field = (name: string) => (other.querySelector(`[data-leg-field="${name}"]`) as HTMLInputElement | HTMLSelectElement | null)?.value || '';
                    const strike = Number(field('strike'));
                    if (this.normalizeLegType(field('type')) === 'PUT'
                        && this.normalizeLegOrderType(field('orderType')) === 'STO'
                        && Number.isFinite(strike) && strike > 0) {
                        putStrikes.add(strike);
                    }
                });
                if (putStrikes.size === 1) {
                    premiumField.value = String([...putStrikes][0]);
                    premiumField.dataset.prefilled = premiumField.value;
                    setPriceMessage(row, 'note', 'Filled from the short put strike. Change it if you paid something else.');
                }
            }
            // A prefilled share price must not stay behind as an option premium.
            if (switchedType !== 'STOCK' && premiumField?.dataset.prefilled) {
                if (premiumField.value === premiumField.dataset.prefilled) premiumField.value = '';
                delete premiumField.dataset.prefilled;
                clearPriceMessage(row, 'note');
            }
            clearPriceMessage(row, 'error');
        });
    }

    const baseUnderlyingType = this.getSelectedUnderlyingType({ fallback: 'Stock' });

    const quantityInput = row.querySelector('[data-leg-field="quantity"]') as HTMLInputElement | null;
    if (quantityInput) {
        if (leg && Number.isFinite(Number(leg.quantity))) {
            quantityInput.value = String(Math.abs(Number(leg.quantity)));
        } else {
            quantityInput.value = '1';
        }
    }

    const executionInput = row.querySelector('[data-leg-field="executionDate"]') as HTMLInputElement | null;
    if (executionInput) {
        executionInput.value = (leg?.executionDate as string) || '';
    }

    const expirationInput = row.querySelector('[data-leg-field="expirationDate"]') as HTMLInputElement | null;
    if (expirationInput) {
        expirationInput.value = (leg?.expirationDate as string) || '';
    }

    const strikeInput = row.querySelector('[data-leg-field="strike"]') as HTMLInputElement | null;
    if (strikeInput) {
        strikeInput.value = Number.isFinite(Number(leg?.strike)) ? String(Number(leg!.strike)) : '';
    }

    const premiumInput = row.querySelector('[data-leg-field="premium"]') as HTMLInputElement | null;
    if (premiumInput) {
        premiumInput.value = Number.isFinite(Number(leg?.premium)) ? String(Number(leg!.premium)) : '';
        // Once the user types, the value is theirs, even if it equals the prefill.
        premiumInput.addEventListener('input', () => {
            if (premiumInput.dataset.prefilled !== undefined) clearPriceMessage(row, 'note');
            delete premiumInput.dataset.prefilled;
            clearPriceMessage(row, 'error');
        });
        if (leg?.priceInferred === true) {
            const strikeField = row.querySelector('[data-leg-field="strike"]') as HTMLInputElement | null;
            if (strikeField) strikeField.value = '';
            showEstimatedPrice(row, premiumInput);
        }
    }

    const feesInput = row.querySelector('[data-leg-field="fees"]') as HTMLInputElement | null;

    // Writes the default-fee-derived amount and tags the field as auto-managed
    // so later quantity edits keep rescaling it.
    const applyDefaultFee = (quantity: number): boolean => {
        if (!feesInput) {
            return false;
        }
        const defaultFee = this.getDefaultFeeForQuantity(Math.abs(quantity) || 1);
        if (defaultFee === null) {
            return false;
        }
        feesInput.value = String(defaultFee);
        feesInput.dataset.feeAuto = 'true';
        return true;
    };

    // Blank rows auto-fill by default; scaffolded rows opt in explicitly so
    // legs rendered from a saved trade never have their recorded fees touched.
    const autoFee = options.autoFee ?? !leg;

    if (feesInput) {
        if (Number.isFinite(Number(leg?.fees))) {
            // Existing leg carries a recorded fee - keep it verbatim.
            feesInput.value = String(Number(leg!.fees));
        } else if (!(autoFee && applyDefaultFee(Math.abs(Number(quantityInput?.value) || 1)))) {
            feesInput.value = '';
        }
    }

    // Rescale the fee as the contract count changes, but only while the field
    // still holds an auto-generated amount - a manual edit opts the row out.
    // Assigning .value programmatically fires no event, so this cannot loop.
    feesInput?.addEventListener('input', () => {
        delete feesInput.dataset.feeAuto;
    });
    quantityInput?.addEventListener('input', () => {
        if (feesInput?.dataset.feeAuto !== 'true') {
            return;
        }
        applyDefaultFee(Math.abs(Number(quantityInput.value) || 1));
    });

    const multiplierInput = row.querySelector('[data-leg-field="multiplier"]') as HTMLInputElement | null;
    if (multiplierInput) {
        const providedMultiplier = Number.isFinite(Number(leg?.multiplier)) && Number(leg!.multiplier) > 0
            ? Number(leg!.multiplier)
            : this.getDefaultMultiplierForLegType(normalizedType, baseUnderlyingType);
        multiplierInput.value = String(providedMultiplier);
        ['change', 'input'].forEach((eventName) => {
            multiplierInput.addEventListener(eventName, () => {
                this.syncLegMultiplierVisibility(row);
            });
        });
    }

    const multiplierToggle = row.querySelector('.trade-leg__multiplier-toggle') as HTMLButtonElement | null;
    if (multiplierToggle) {
        multiplierToggle.addEventListener('click', (event) => {
            event.preventDefault();
            const isOpen = row.classList.toggle('trade-leg--multiplier-open');
            if (!isOpen) {
                this.applyUnderlyingTypeToLegMultipliers({ row, force: false });
            }
            this.syncLegMultiplierVisibility(row);
        });
    }

    const underlyingInput = row.querySelector('[data-leg-field="underlyingPrice"]') as HTMLInputElement | null;
    const shouldAutoFillPrice = underlyingInput && !Number.isFinite(Number(leg?.underlyingPrice));

    if (underlyingInput) {
        if (Number.isFinite(Number(leg?.underlyingPrice))) {
            // Use provided underlying price (e.g., when editing existing leg)
            underlyingInput.value = String(Number(leg!.underlyingPrice));
        }
        // Auto-fill will happen after row is appended to DOM
    }

    const removeButton = row.querySelector('.trade-leg__remove') as HTMLButtonElement | null;
    if (removeButton) {
        removeButton.addEventListener('click', () => {
            this.removeLegFormRow(row);
        });
    }

    // Close Leg button - creates a closing leg with inverted action
    const closeButton = row.querySelector('.trade-leg__close') as HTMLButtonElement | null;
    if (closeButton) {
        closeButton.addEventListener('click', () => {
            this.createClosingLegFromRow(row);
        });
    }

    container.appendChild(row);
    this.applyUnderlyingTypeToLegMultipliers({ row, force: !leg });
    this.syncLegMultiplierVisibility(row);
    this.syncLegTypeFieldVisibility(row);
    this.updateLegRowNumbers();

    // Auto-fill underlying price AFTER row is in the DOM
    if (shouldAutoFillPrice && underlyingInput) {
        this.autoFillUnderlyingPrice(underlyingInput);
    }

    return row;
}

export function removeLegFormRow(
    this: LegFormContext,
    row: HTMLElement
): void {
    const container = this.getLegsContainer();
    if (!container || !row) {
        return;
    }

    container.removeChild(row);

    if (container.children.length === 0) {
        this.addLegFormRow();
    } else {
        this.updateLegRowNumbers();
        this.applyUnderlyingTypeToLegMultipliers({ force: false });
    }
}

export function createClosingLegFromRow(
    this: LegFormContext,
    sourceRow: HTMLElement
): void {
    if (!sourceRow) {
        return;
    }

    // Extract values from the source leg
    const orderTypeSelect = sourceRow.querySelector('[data-leg-field="orderType"]') as HTMLSelectElement | null;
    const typeSelect = sourceRow.querySelector('[data-leg-field="type"]') as HTMLSelectElement | null;
    const quantityInput = sourceRow.querySelector('[data-leg-field="quantity"]') as HTMLInputElement | null;
    const executionInput = sourceRow.querySelector('[data-leg-field="executionDate"]') as HTMLInputElement | null;
    const expirationInput = sourceRow.querySelector('[data-leg-field="expirationDate"]') as HTMLInputElement | null;
    const strikeInput = sourceRow.querySelector('[data-leg-field="strike"]') as HTMLInputElement | null;
    const multiplierInput = sourceRow.querySelector('[data-leg-field="multiplier"]') as HTMLInputElement | null;

    const orderType = orderTypeSelect?.value || 'BTO';
    const instrumentType = typeSelect?.value || 'CALL';
    const quantity = quantityInput?.value || '1';
    const executionDate = executionInput?.value || '';
    const expirationDate = expirationInput?.value || '';
    const strike = strikeInput?.value || '';
    const multiplier = multiplierInput?.value || '';

    // Determine the closing order type
    // BTO -> STC (bought to open, sell to close)
    // STO -> BTC (sold to open, buy to close)
    // BTC -> already a close, don't create another
    // STC -> already a close, don't create another
    let closingOrderType: string;
    if (orderType === 'BTO') {
        closingOrderType = 'STC';
    } else if (orderType === 'STO') {
        closingOrderType = 'BTC';
    } else {
        // Already a closing leg - show notification
        this.showNotification('This leg is already a closing position.', 'warning');
        return;
    }

    // Get today's date as the default execution date for the closing leg
    const today = todayISO(new Date());

    const qty = Math.abs(Number(quantity) || 1);

    // Build the closing leg data. `fees` is left off deliberately so the row
    // seeds from the default-fee setting and keeps tracking the quantity field.
    const closingLeg: Record<string, unknown> = {
        orderType: closingOrderType,
        type: instrumentType,
        quantity: qty,
        executionDate: today,
        expirationDate: expirationDate,
        strike: strike,
        premium: '', // User must enter
        multiplier: multiplier
    };

    // Add the closing leg
    const newRow = this.addLegFormRow(closingLeg, { autoFee: true });

    // Highlight the new leg briefly
    if (newRow) {
        newRow.classList.add('trade-leg--highlight');
        newRow.scrollIntoView({ behavior: 'smooth', block: 'center' });

        // Focus on the premium field since that's what the user needs to enter
        setTimeout(() => {
            const premiumInput = newRow.querySelector('[data-leg-field="premium"]') as HTMLInputElement | null;
            if (premiumInput) {
                premiumInput.focus();
            }
            // Remove highlight after animation
            setTimeout(() => {
                newRow.classList.remove('trade-leg--highlight');
            }, 1500);
        }, 100);
    }
}

export function updateLegRowNumbers(this: LegFormContext): void {
    const container = this.getLegsContainer();
    if (!container) {
        return;
    }

    Array.from(container.querySelectorAll('.trade-leg')).forEach((row, index) => {
        const label = row.querySelector('[data-leg-label]') as HTMLElement | null;
        if (label) {
            label.textContent = `Leg ${index + 1}`;
        }

        const removeButton = row.querySelector('.trade-leg__remove') as HTMLButtonElement | null;
        if (removeButton) {
            removeButton.disabled = container.children.length === 1;
        }
    });
}

export function collectLegsFromForm(this: LegFormContext): Record<string, unknown>[] | null {
    const container = this.getLegsContainer();
    if (!container) {
        return [];
    }

    const rows = Array.from(container.querySelectorAll('.trade-leg')) as HTMLElement[];
    if (rows.length === 0) {
        return [];
    }

    const legs: Record<string, unknown>[] = [];
    const errors: string[] = [];

    rows.forEach((row, index) => {
        clearPriceMessage(row, 'error');
        const getFieldValue = (name: string): string => {
            const field = row.querySelector(`[data-leg-field="${name}"]`) as HTMLInputElement | HTMLSelectElement | null;
            return field ? field.value : '';
        };

        const orderType = this.normalizeLegOrderType(getFieldValue('orderType') || 'BTO');
        const type = this.normalizeLegType(getFieldValue('type') || 'CALL');

        const parsed = LegFormInputSchema.safeParse({
            id: (row as HTMLElement & { dataset: DOMStringMap }).dataset.legId || this.generateLegId(index),
            orderType,
            type,
            quantity: getFieldValue('quantity'),
            multiplier: getFieldValue('multiplier'),
            executionDate: getFieldValue('executionDate'),
            expirationDate: getFieldValue('expirationDate'),
            strike: getFieldValue('strike'),
            premium: getFieldValue('premium'),
            fees: getFieldValue('fees'),
            underlyingPrice: getFieldValue('underlyingPrice'),
        });

        if (!parsed.success) {
            errors.push(formatZodIssues(parsed.error, `Leg ${index + 1}`));
            return;
        }

        const parsedLeg = parsed.data;
        // A blank share price would book the shares at $0 unnoticed. A typed 0 is
        // accepted (worthless sale, free shares); unpriced buys are reported.
        if (parsedLeg.type === 'STOCK'
            && !getFieldValue('premium').toString().trim() && !(Number(parsedLeg.strike) > 0)) {
            errors.push(`Leg ${index + 1}: enter the price per share for the stock leg (for a put assignment, the put strike).`);
            setPriceMessage(row, 'error', 'Enter the price per share. For a put assignment, enter the put strike.');
            return;
        }
        const multiplier = Number.isFinite(parsedLeg.multiplier)
            ? parsedLeg.multiplier as number
            : this.getDefaultMultiplierForLegType(parsedLeg.type);

        const legData: Record<string, unknown> = {
            ...parsedLeg,
            multiplier
        };

        if (row.dataset.executionTimestamp) legData.executionTimestamp = row.dataset.executionTimestamp;
        if (row.dataset.brokerTimeZone) legData.brokerTimeZone = row.dataset.brokerTimeZone;
        if (row.dataset.isAssignment === 'true') legData.isAssignment = true;
        if (row.dataset.importSource) legData.importSource = row.dataset.importSource;

        // An untouched estimate is not user data: keep the leg unpriced.
        const premiumInput = row.querySelector('[data-leg-field="premium"]') as HTMLInputElement | null;
        if (parsedLeg.type === 'STOCK' && premiumInput?.dataset.inferred
            && premiumInput.value === premiumInput.dataset.inferred) {
            legData.premium = 0;
            legData.strike = null;
        }

        // Shares have no strike. When a per-share premium is present the hidden
        // strike box is pure leftover, so drop it rather than let cost-basis math
        // pick it up - `strike` stays the documented fallback when premium is 0.
        if ((parsedLeg.type === 'STOCK' || parsedLeg.type === 'CASH')
            && Number(legData.premium) > 0) {
            legData.strike = null;
        }

        legs.push(legData);
    });

    if (errors.length > 0) {
        this.showNotification(errors.join('\n'), 'error');
        (container.querySelector('[aria-invalid="true"]') as HTMLElement | null)?.focus();
        return null;
    }

    return legs;
}
