// src/database/other-tabs.ts — the app open in several tabs. They share one stored journal, so each
// tab takes over what another one saves. Uses the .call(this, …) delegation pattern.

import { APP_CONFIG, LOCAL_STORAGE_KEY } from '@core/config'
import { hasUnsavedMark, safeLocalStorage } from '@core/storage'
import { openStoredDatabase, type PersistContext } from './persist'
import { dividendsOf } from '@trades/dividends'

type TradeRecord = Record<string, unknown>

interface OtherTabsContext extends PersistContext {
    currentEditingId: unknown
    currentEditingTrade: TradeRecord | null
    tradeMergeSelection: Set<unknown>
    followOtherTab(): void
    showView(name: string): void
}

/** The views that show trades and hold nothing the user is still typing. */
const REDRAWN_VIEWS = new Set(['dashboard', 'trades-list', 'credit-playbook', 'watchlist']);

export function watchOtherTabs(this: OtherTabsContext): void {
    window.addEventListener('storage', event => {
        if (event.key === LOCAL_STORAGE_KEY || event.key === APP_CONFIG.STORAGE.UNSAVED_CHANGES) this.followOtherTab();
    });
}

/** What the trade form shows. Prices that refresh by themselves are not part of it. */
const formContent = (trade: TradeRecord): string => JSON.stringify([
    ...['ticker', 'strategy', 'underlyingType', 'statusOverride', 'exitReason', 'notes'].map(name => trade[name] || ''),
    ...(Array.isArray(trade.legs) ? trade.legs as TradeRecord[] : []).map(leg =>
        ['orderType', 'type', 'quantity', 'strike', 'premium', 'fees', 'executionDate', 'expirationDate'].map(name => leg[name] ?? '')),
    dividendsOf(trade)
]);

/** Keeps an open trade form usable: its trade is now another object, or gone. */
function keepEditing(app: OtherTabsContext, before: string | null): void {
    if (before === null) return;
    const trade = app.trades.find(({ id }) => String(id) === String(app.currentEditingId)) ?? null;
    app.currentEditingTrade = trade;
    if (!trade) {
        app.currentEditingId = null;
        app.showNotification('The trade you are editing was deleted in another tab. Saving it adds it again.', 'warning');
    } else if (formContent(trade) !== before) {
        app.showNotification('The trade you are editing was changed in another tab. Saving it replaces that change.', 'warning');
    }
}

/** Takes over the journal that another tab has stored, if it differs from the one shown here. */
export function followOtherTab(this: OtherTabsContext): void {
    // Not opened (Always start blank): this tab does not show the stored journal.
    if (this.storedDatabaseText === undefined) return;
    const text = safeLocalStorage.getItem(LOCAL_STORAGE_KEY);
    if (text !== null && text !== this.storedDatabaseText) {
        const editing = this.currentEditingTrade ? formContent(this.currentEditingTrade) : null;
        const known = this.storedDatabaseText;
        try {
            this.storedDatabaseText = text;
            openStoredDatabase(this, JSON.parse(text));
        } catch (error) {
            // Saving stays blocked, so that this tab cannot overwrite it.
            this.storedDatabaseText = known;
            console.warn('Failed to load the change of another tab:', error);
            this.showNotification('Your journal was changed in another tab, and this tab cannot read it. Reload this page.', 'error');
            return;
        }
        keepEditing(this, editing);
        this.importSummary = null;
        this.importMergeSelection.clear();
        this.tradeMergeSelection.clear();
        this.renderImportSummary();
        this.refreshImportMergeList();
        if (REDRAWN_VIEWS.has(this.currentView)) this.showView(this.currentView);
    }
    this.hasUnsavedChanges = hasUnsavedMark();
    this.updateUnsavedIndicator();
}
