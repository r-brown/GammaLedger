// src/ui/views.ts — Wave 9: View switching, form resets, and trade submission.
// Uses the .call(this, …) delegation pattern.

import { TradeFormInputSchema, formatZodIssues } from '@core/schema'
import { APP_CONFIG } from '@core/config'
import { safeLocalStorage } from '@core/storage'
import { setAddress, titleOf } from './addresses'
import { updateEmptyJournal } from './dashboard/empty-journal'
import type { LegFormRowOptions } from '@trades/leg-form'
import type { AIStatusVariant, FinnhubState } from '@types-gl/integrations'
import type { ToastVariant } from '@types-gl/common'

type TradeRecord = Record<string, unknown>

interface ViewsContext {
  currentView: string
  currentEditingId: unknown
  currentEditingTrade: TradeRecord | null
  blankTradeForm: string | null
  trades: TradeRecord[]
  finnhub: Pick<FinnhubState, 'lastStatus' | 'elements'>
  updateDashboard(): void
  resetAddTradeForm(): void
  updateTradesList(): void
  setupImportControls(): void
  renderImportLog(): void
  initializeCreditPlaybookControls(): void
  updateCreditPlaybookView(): void
  releaseCreditPlaybookGrid(): void
  stopQuoteAutoRefresh(): void
  syncQuoteScopesToActiveView(): void
  updateFinnhubStatus(message: string, variant: AIStatusVariant, delay: number): void
  collectLegsFromForm(): TradeRecord[] | null
  collectDividendsFromForm(): TradeRecord[] | null
  renderDividendRows(dividends?: unknown): void
  showNotification(message: string, type: ToastVariant): void
  normalizeUnderlyingType(value: unknown, opts: { fallback: string }): string
  normalizeTradeStatusInput(value: unknown): string | null
  enrichTradeData(data: TradeRecord): TradeRecord
  updateTrade(data: TradeRecord): boolean
  saveToStorage(): void
  markUnsavedChanges(): void
  filterTrades(): void
  renderLegForms(legs: unknown[], options?: LegFormRowOptions): void
  buildStrategyTemplateLegs(strategy: string): unknown[] | null
  setTodayDate(): void
  updateTickerPreview(ticker: string): void
  createTickerElement(ticker: unknown, className?: string, opts?: Record<string, unknown>): HTMLElement
  generateTickerLink(ticker: string): string
  normalizeTradeStatusInput(value: unknown): string | null
  normalizeUnderlyingType(value: unknown, opts: { fallback: string }): string
  showView(viewName: string): void
  renderWatchlistView(): void
  refreshSettingsStatus?(): void
}

export function showView(this: ViewsContext, viewName: string): void {
    if (this.currentView === 'credit-playbook' && viewName !== 'credit-playbook') {
        this.releaseCreditPlaybookGrid();
        this.stopQuoteAutoRefresh();
    }

    // Leaving an in-progress edit via any nav item other than Cancel/Save must
    // still drop the edit session — otherwise the next "add-trade" entry sees a
    // stale currentEditingId and skips resetAddTradeForm() below, resurrecting
    // the previous trade's prefilled data.
    if (this.currentView === 'add-trade' && viewName !== 'add-trade' && this.currentEditingId) {
        this.currentEditingId = null;
        this.currentEditingTrade = null;
        this.blankTradeForm = null;
    }

    // Update navigation
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.remove('active');
        item.removeAttribute('aria-current');
    });
    const navItem = document.querySelector(`[data-view="${viewName}"]`);
    if (navItem) {
        navItem.classList.add('active');
        navItem.setAttribute('aria-current', 'page');
    }

    // Update views
    document.querySelectorAll('.view').forEach(view => {
        view.classList.remove('active');
    });
    const targetView = document.querySelector(`.${viewName}-view`);
    if (targetView) {
        targetView.classList.add('active');
    }

    // Update page title
    const titleText = this.currentEditingId && viewName === 'add-trade' ? 'Edit Trade' : titleOf(viewName);
    const titleEl = document.getElementById('page-title');
    if (titleEl) titleEl.textContent = titleText;
    document.title = `${titleText} · GammaLedger`;

    setAddress(viewName);
    if (this.currentView !== viewName && document.scrollingElement) document.scrollingElement.scrollTop = 0;
    this.currentView = viewName;
    updateEmptyJournal.call(this);

    // Free-tier budget is 60 calls/minute: drop queued work and abort in-flight
    // fetches for the view we just left, so the one now on screen gets the whole
    // budget. Runs before the per-view loaders below, which re-prime the
    // now-visible scope against a clean queue.
    this.syncQuoteScopesToActiveView();

    // Load view-specific data
    switch (viewName) {
        case 'dashboard':
            this.updateDashboard();
            break;
        case 'add-trade':
            // A trade that was started before looking at another page is still there.
            if (!this.currentEditingId && !hasTradeDraft.call(this)) {
                this.resetAddTradeForm();
            }
            break;
        case 'trades-list':
            this.updateTradesList();
            break;
        case 'import':
            this.setupImportControls();
            this.renderImportLog();
            break;
        case 'credit-playbook':
            this.initializeCreditPlaybookControls();
            this.updateCreditPlaybookView();
            break;
        case 'watchlist':
            this.renderWatchlistView();
            break;
        case 'settings': {
            const lastStatus = this.finnhub?.lastStatus;
            if (lastStatus && this.finnhub?.elements?.status) {
                this.updateFinnhubStatus(lastStatus.message, lastStatus.variant, 0);
            }
            this.refreshSettingsStatus?.();
            break;
        }
    }
}

/** Fills the "Last used" optgroup with every strategy in the loaded trades, most used first. */
function populateLastUsedStrategies(this: ViewsContext): void {
    const group = document.getElementById('strategy-last-used') as HTMLOptGroupElement | null;
    if (!group) return;

    const usage = new Map<string, { count: number; latest: string }>();
    for (const trade of this.trades ?? []) {
        const strategy = typeof trade.strategy === 'string' ? trade.strategy.trim() : '';
        if (!strategy) continue;
        const opened = typeof trade.openedDate === 'string' ? trade.openedDate : '';
        const entry = usage.get(strategy) ?? { count: 0, latest: '' };
        entry.count += 1;
        if (opened > entry.latest) entry.latest = opened;
        usage.set(strategy, entry);
    }

    // Ties: most recently opened first, then alphabetical.
    const ordered = Array.from(usage.entries())
        .sort((a, b) => b[1].count - a[1].count
            || b[1].latest.localeCompare(a[1].latest)
            || a[0].localeCompare(b[0]))
        .map(([strategy]) => strategy);

    group.replaceChildren(...ordered.map(strategy => {
        const option = document.createElement('option');
        option.value = strategy;
        option.textContent = strategy;
        return option;
    }));
    group.hidden = ordered.length === 0;
}

/** Everything typed or chosen in the trade form, as one text to compare. */
function tradeFormText(): string {
    // The text in the strategy field only repeats the chosen strategy.
    const fields = document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        '#add-trade-form :is(input, select, textarea):not(#strategy-search)');
    return JSON.stringify(Array.from(fields, field => field.value));
}

/** True while a new trade is started but not saved: the form differs from how it was handed out. */
function hasTradeDraft(this: Pick<ViewsContext, 'blankTradeForm' | 'currentEditingId'>): boolean {
    return !this.currentEditingId && this.blankTradeForm !== null && this.blankTradeForm !== tradeFormText();
}

/** Clears a started trade once the user agrees. False when they want to keep it. */
export function discardTradeDraft(this: ViewsContext): boolean {
    if (!hasTradeDraft.call(this)) return true;
    if (!confirm('You started a new trade that is not saved yet. Discard it?')) return false;
    this.resetAddTradeForm();
    return true;
}

export function resetAddTradeForm(this: ViewsContext): void {
    populateLastUsedStrategies.call(this);
    const form = document.getElementById('add-trade-form') as HTMLFormElement | null;
    if (form) {
        form.reset();
    }

    const underlyingTypeSelect = document.getElementById('underlyingType') as HTMLSelectElement | null;
    if (underlyingTypeSelect) {
        underlyingTypeSelect.value = 'Stock';
    }

    const tradeStatusSelect = document.getElementById('tradeStatus') as HTMLSelectElement | null;
    if (tradeStatusSelect) {
        tradeStatusSelect.value = '';
    }

    // Preselect the last-used strategy and scaffold its template legs so the
    // remembered strategy pre-fills exactly like an explicit user change would.
    // Setting `.value` programmatically doesn't fire `change`, so the picker's
    // change handler never runs — build the template here instead.
    const strategySelect = document.getElementById('strategy') as HTMLSelectElement | null;
    const lastStrategy = safeLocalStorage.getItem(APP_CONFIG.STORAGE.LAST_STRATEGY);
    let templateLegs: unknown[] | null = null;
    if (strategySelect && lastStrategy
        && Array.from(strategySelect.options).some(option => option.value === lastStrategy)) {
        strategySelect.value = lastStrategy;
        templateLegs = this.buildStrategyTemplateLegs(lastStrategy);
    }
    this.currentEditingId = null;
    this.currentEditingTrade = null;
    this.renderLegForms(templateLegs ?? [], { autoFee: true });
    this.renderDividendRows();

    this.setTodayDate();
    this.updateTickerPreview('');
    this.blankTradeForm = tradeFormText();
}

export function handleTradeSubmit(this: ViewsContext): void {
    const form = document.getElementById('add-trade-form') as HTMLFormElement | null;
    if (!form) {
        return;
    }

    const formData = new FormData(form);
    const legs = this.collectLegsFromForm();
    if (legs === null) {
        return;
    }
    if (legs.length === 0) {
        this.showNotification('Add at least one leg before saving the trade.', 'error');
        return;
    }
    const dividends = this.collectDividendsFromForm();
    if (dividends === null) {
        return;
    }

    const parsedTrade = TradeFormInputSchema.safeParse({
        ticker: formData.get('ticker'),
        strategy: formData.get('strategy'),
        underlyingType: formData.get('underlyingType'),
        tradeStatus: formData.get('tradeStatus'),
        exitReason: formData.get('exitReason'),
        notes: formData.get('notes')
    });
    if (!parsedTrade.success) {
        this.showNotification(formatZodIssues(parsedTrade.error), 'error');
        return;
    }

    const formValues = parsedTrade.data;
    if (formValues.strategy) {
        safeLocalStorage.setItem(APP_CONFIG.STORAGE.LAST_STRATEGY, String(formValues.strategy));
    }
    const underlyingType = this.normalizeUnderlyingType(formValues.underlyingType, { fallback: 'Stock' });
    const statusOverride = this.normalizeTradeStatusInput(formValues.tradeStatus || '');

    const tradeData: TradeRecord = {
        ticker: formValues.ticker,
        strategy: formValues.strategy,
        exitReason: formValues.exitReason,
        notes: formValues.notes,
        legs,
        dividends,
        underlyingType
    };

    if (statusOverride) {
        tradeData.statusOverride = statusOverride;
    }

    if (this.currentEditingId) {
        tradeData.id = this.currentEditingId;
        if (this.updateTrade(tradeData)) {
            this.showNotification('Trade updated successfully', 'success');
            this.resetAddTradeForm();
            this.showView('trades-list');
        }
        return;
    }

    tradeData.id = Date.now();
    const enrichedTrade = this.enrichTradeData(tradeData);
    this.trades.push(enrichedTrade);
    this.saveToStorage();
    this.markUnsavedChanges();

    this.resetAddTradeForm();
    this.showView('dashboard');
}

export function updateTrade(this: ViewsContext, tradeData: TradeRecord): boolean {
    try {
        const index = this.currentEditingTrade
            ? this.trades.indexOf(this.currentEditingTrade)
            : this.trades.findIndex(t => t.id === this.currentEditingId);
        if (index === -1) {
            return false;
        }
        const existingId = this.trades[index]?.id;
        tradeData.id = existingId ?? this.currentEditingId;
        const enrichedTrade = this.enrichTradeData(tradeData);
        this.trades[index] = enrichedTrade;
        this.currentEditingTrade = this.trades[index];
        this.saveToStorage();
        this.markUnsavedChanges();
        return true;
    } catch (error) {
        console.error('Error updating trade:', error);
        return false;
    }
}

export function setTodayDate(this: ViewsContext & { currentDate: Date }): void {
    const today = this.currentDate;
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    const todayString = `${year}-${month}-${day}`;

    const entryDateField = document.getElementById('entryDate') as HTMLInputElement | null;
    if (entryDateField && !this.currentEditingId) {
        entryDateField.value = todayString;
    }
}

export function updateTickerPreview(this: ViewsContext, ticker: string): void {
    const preview = document.getElementById('ticker-preview');
    if (!preview) return;

    if (ticker && ticker.trim()) {
        const tickerUpper = ticker.toUpperCase().trim();

        preview.innerHTML = '';
        const text = document.createTextNode('Search ');
        preview.appendChild(text);

        const link = this.createTickerElement(tickerUpper, 'ticker-link');
        preview.appendChild(link);
    } else {
        preview.innerHTML = '';
    }
}
