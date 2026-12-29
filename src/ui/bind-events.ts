// Connects the page's buttons, forms and filters to the app. Runs once, at the start.

import { followAddress } from './addresses'
import { setupHeader } from './header'
import { setupTradeFigures, type TradeFiguresContext } from './trade-figures'
import { setupEmptyJournal } from './dashboard/empty-journal'
import { initDashboardTabs } from './dashboard/tabs.js'

/** What the page's controls call in the app. */
interface EventsContext extends TradeFiguresContext {
    addLegFormRow(): unknown
    aiChatPendingRequest: boolean | Promise<unknown> | null
    applyUnderlyingTypeToLegMultipliers(options?: { force?: boolean }): void
    askCoachWatchlistScan(): Promise<unknown>
    autoFillUnderlyingPricesForLegs(): Promise<void>
    currentView: string
    exportToCSV(): void
    filterTrades(): void
    handleAIChatSubmit(): Promise<void>
    handleAIQuickPrompt(prompt: string, options?: { promptType?: string | null }): Promise<void>
    handleTradeSubmit(): void
    initTickerPLToggle(): void
    initializeAssignedPositionsStatusFilter(): void
    initializeCreditPlaybookControls(): void
    initializeCumulativePLControls(): void
    initializeGranularityControls(): void
    initializeLegPasteControls(): void
    initializeDividendControls(): void
    loadDatabase(): Promise<void>
    newDatabase(): void
    normalizeFilterSelect(select: HTMLSelectElement): void
    openSettingsSection(section: string): void
    receiveIdea(encoded: string | null): void
    renderLegForms(legs?: Record<string, unknown>[]): void
    resetAddTradeForm(): void
    saveDatabase(): Promise<void>
    setTodayDate(): void
    setupAIChatDraftImport(): void
    setupAIChatResizeHandle(): void
    setupCommandPalette(): void
    setupImportControls(): void
    setupKeyboardShortcuts(): void
    setupResponsiveFilters(): void
    setupStrategyPicker(): void
    setupTradesMergeControls(): void
    showView(name: string): void
    sortCreditPlaybook(key: string): void
    sortTrades(key: string): void
    stopAIChatRequest(): void
    toggleAIChat(forceOpen?: boolean | null): void
    toggleCommandPalette(force?: boolean): void
    updateTickerPreview(ticker: string): void
}

export function bindEvents(this: EventsContext): void {
    // Navigation
    document.querySelectorAll('.nav-item').forEach(item => {
        item.addEventListener('click', () => {
            const view = item.getAttribute('data-view');
            if (view) {
                this.showView(view);
            }
        });
    });

    // File management
    const saveButton = document.getElementById('save-database-btn');
    if (saveButton) {
        saveButton.addEventListener('click', async (e) => {
            e.preventDefault();
            await this.saveDatabase();
        });
    }

    const loadButton = document.getElementById('load-database-btn');
    if (loadButton) {
        loadButton.addEventListener('click', async (e) => {
            e.preventDefault();
            await this.loadDatabase();
        });
    }

    const newButton = document.getElementById('new-database-btn');
    if (newButton) {
        newButton.addEventListener('click', (e) => {
            e.preventDefault();
            this.newDatabase();
        });
    }

    this.setupImportControls();
    this.setupTradesMergeControls();

    // Add trade form
    const addTradeForm = document.getElementById('add-trade-form');
    if (addTradeForm) {
        addTradeForm.addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleTradeSubmit();
        });
    }

    const addLegButton = document.getElementById('add-leg-button');
    if (addLegButton) {
        addLegButton.addEventListener('click', () => this.addLegFormRow());
    }

    this.initializeLegPasteControls();
    this.initializeDividendControls();

    const cancelTradeButton = document.getElementById('cancel-trade');
    if (cancelTradeButton) {
        cancelTradeButton.addEventListener('click', (event) => {
            event.preventDefault();
            this.resetAddTradeForm();
            this.showView('trades-list');
        });
    }

    // Ticker preview
    const tickerInput = document.getElementById('ticker');
    if (tickerInput) {
        tickerInput.addEventListener('input', (e) => {
            this.updateTickerPreview((e.target as HTMLInputElement).value);
        });

        tickerInput.addEventListener('change', () => {
            this.autoFillUnderlyingPricesForLegs();
        });

        tickerInput.addEventListener('blur', () => {
            this.autoFillUnderlyingPricesForLegs();
        });
    }

    const underlyingTypeSelect = document.getElementById('underlyingType');
    if (underlyingTypeSelect) {
        underlyingTypeSelect.addEventListener('change', () => {
            this.applyUnderlyingTypeToLegMultipliers({ force: false });
        });
    }

    // Strategy picker: ⭐ templates + type-ahead filter
    this.setupStrategyPicker();
    setupTradeFigures.call(this);

    // Global keyboard shortcuts + `?` help dialog
    this.setupKeyboardShortcuts();

    // ⌘K command palette
    this.setupCommandPalette();
    setupHeader.call(this);
    setupEmptyJournal.call(this);
    followAddress.call(this);

    // Dashboard tab groups (analytics charts, positions tables)
    initDashboardTabs();
    this.initTickerPLToggle();

    // Trades list filters
    ['filter-strategy', 'filter-status'].forEach(filterId => {
        const filterElement = document.getElementById(filterId) as HTMLSelectElement | null;
        if (filterElement) {
            filterElement.addEventListener('change', () => {
                this.normalizeFilterSelect(filterElement);
                this.filterTrades();
            });
            this.normalizeFilterSelect(filterElement);
        }
    });

    const tickerSearch = document.getElementById('search-ticker');
    if (tickerSearch) {
        tickerSearch.addEventListener('input', () => this.filterTrades());
    }

    // Export CSV
    const exportButton = document.getElementById('export-csv');
    if (exportButton) {
        exportButton.addEventListener('click', () => this.exportToCSV());
    }

    // Sortable columns
    document.querySelectorAll('.sortable').forEach(header => {
        header.addEventListener('click', () => {
            const sortBy = header.getAttribute('data-sort');
            if (!sortBy) {
                return;
            }

            const context = header.getAttribute('data-sort-context') || 'trades';
            if (context === 'credit-playbook') {
                this.sortCreditPlaybook(sortBy);
            } else {
                this.sortTrades(sortBy);
            }
        });
    });

    // One button in the header, one in the bottom right corner.
    for (const id of ['ai-chat-toggle', 'ai-chat-corner']) {
        document.getElementById(id)?.addEventListener('click', () => this.toggleAIChat());
    }

    const aiChatClose = document.getElementById('ai-chat-close');
    if (aiChatClose) {
        aiChatClose.addEventListener('click', () => this.toggleAIChat(false));
    }

    const aiChatForm = document.getElementById('ai-chat-form');
    if (aiChatForm) {
        aiChatForm.addEventListener('submit', (event) => {
            event.preventDefault();
            this.handleAIChatSubmit();
        });
    }
    document.getElementById('ai-chat-stop')?.addEventListener('click', () => this.stopAIChatRequest());

    document.querySelectorAll('.ai-chat__quick-btn').forEach(button => {
        button.addEventListener('click', () => {
            const prompt = button.getAttribute('data-ai-prompt');
            const promptType = button.getAttribute('data-ai-prompt-type') || null;
            if (promptType === 'watchlist_scan') {
                if (this.aiChatPendingRequest || button.getAttribute('aria-busy') === 'true') return;
                // Missing market data is collected first (with progress and a "Scan now" choice), then JEV pre-grades.
                button.setAttribute('aria-busy', 'true');
                void this.askCoachWatchlistScan().finally(() => button.removeAttribute('aria-busy'));
                return;
            }
            if (prompt) {
                this.handleAIQuickPrompt(prompt, { promptType });
            }
        });
    });

    const aiChatRoot = document.getElementById('ai-chat');
    if (aiChatRoot) {
        aiChatRoot.addEventListener('click', (event) => {
            const target = event.target instanceof Element ? event.target : null;
            const anchor = target?.closest('a[href="#settings"]');
            if (!anchor) {
                return;
            }

            event.preventDefault();
            this.showView('settings');
            this.openSettingsSection('ai');
            this.toggleAIChat(false);

            const keyField = document.getElementById('openrouter-api-key');
            if (keyField) {
                setTimeout(() => keyField.focus(), 120);
            }
        });
    }

    // Ensure the trade form starts with at least one leg row
    this.renderLegForms([]);

    this.setupAIChatResizeHandle();
    this.setupAIChatDraftImport();

    // Set default entry date to today
    this.setTodayDate();

    // Responsive enhancements for trades filters
    this.setupResponsiveFilters();
    this.initializeCumulativePLControls();
    this.initializeGranularityControls();
    this.initializeAssignedPositionsStatusFilter();
    this.initializeCreditPlaybookControls();
}
