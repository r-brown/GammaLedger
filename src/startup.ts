// Starts the app: loads settings and data, then prepares every part of the page.

import { reusingResults, type ReuseContext } from '@calculations/reuse'
import { SAMPLE_DATABASE_NAME } from '@core/config'
import { BUILTIN_SAMPLE_DATA } from './core/sample-data.js'
import { watchThemeChanges } from './ui/charts/chart-theme'
import { setAddress, takeIdeaFromAddress, viewFromAddress } from './ui/addresses'
import type { StartupBehavior } from './settings/startup-behavior.js'
import type { EnrichedTrade } from '@types-gl/trade'

/** What starting the app sets and calls. */
interface StartupContext extends ReuseContext {
    bindEvents(): void
    checkBrowserCompatibility(): void
    currentFileHandle: FileSystemFileHandle | null
    currentFileLastModified: number | null
    currentFileName: string
    followOtherTab(): void
    fetchEarningsCalendar(tickers: string[], until: string): Promise<unknown>
    finnhub: { apiKey: string | null }
    hasUnsavedChanges: boolean
    hydrateMarketResearch(): void
    initMarketStatus(): void
    initializeAIChat(): void
    initializeAICoachConsent(): void
    initializeAIMaxTokensControls(): void
    initializeAccountSizeControls(): void
    initializeAnnouncementBanner(): void
    initializeDefaultFeeControls(): void
    initializeDisclaimerBanner(): void
    initializeExternalAnalyticsControls(): void
    initializeFinnhubControls(): void
    initializeFinnhubRateLimitControls(): void
    initializeJevControls(): void
    initializeOpenRouterControls(): void
    initializeSchwabControls(): void
    initializeSettingsPage(): void
    initializeShareCard(): void
    initializeSidebarToggle(): void
    initializeStartupBehaviorControls(): void
    initializeThemeControls(): void
    loadAISettings(): void
    loadAccountSizeFromStorage(): void
    loadDefaultDatabase(): Promise<unknown>
    loadFinnhubConfigFromStorage(): Promise<unknown>
    loadFromStorage(): Promise<boolean>
    loadOpenRouterConfigFromStorage(): Promise<unknown>
    loadSchwabConfigFromStorage(): Promise<unknown>
    loadStartupBehaviorFromStorage(): void
    loadWatchlistScanHistory(): void
    processLoadedData(data: unknown, options: { fileName: string; source: string }): void
    receiveIdea(encoded: string | null): void
    saveToStorage(options?: { fileName?: string }): void
    setupSampleDataBannerActions(): void
    showView(name: string): void
    startupBehavior: StartupBehavior
    supportsFileSystemAccess: boolean
    trades: EnrichedTrade[]
    updateActivePositionsTable(): void
    updateAllCharts(): void
    updateDashboard(): void
    updateFileNameDisplay(): void
    updateUnsavedIndicator(): void
    watchOtherTabs(): void
}

export async function init(this: StartupContext): Promise<void> {
    // First of all, so that the idea does not stay in the address.
    const sharedIdea = takeIdeaFromAddress('dashboard');
    try {
        this.initializeThemeControls();
        watchThemeChanges(() => this.updateAllCharts());
        this.loadStartupBehaviorFromStorage();
        // Early: it deletes the retired Gemini key, which must not wait for a journal that fails to load.
        this.loadAISettings();
        await this.loadSchwabConfigFromStorage();
        if (this.startupBehavior === 'manual') {
            this.currentFileHandle = null;
            this.currentFileLastModified = null;
            this.currentFileName = 'Unsaved Database';
            this.hasUnsavedChanges = false;
            this.updateUnsavedIndicator();
        }
        // True whenever a database is stored, even an empty or unreadable one.
        const hadStoredDatabase = this.startupBehavior !== 'manual' && await this.loadFromStorage();
        await this.loadFinnhubConfigFromStorage();
        // Saved Finnhub research (metrics, signals, earnings) and the last scan's verdicts.
        this.hydrateMarketResearch();
        this.loadWatchlistScanHistory();
        await this.loadOpenRouterConfigFromStorage();
        this.loadAccountSizeFromStorage();
        if (this.startupBehavior === 'manual') {
            this.updateFileNameDisplay();
        } else if (!hadStoredDatabase) {
            // First run only: the sample would overwrite a stored (even empty "New Database") copy.
            await this.loadDefaultDatabase();
        } else {
            this.updateFileNameDisplay();
        }
        reusingResults(this, () => preparePage.call(this));
        this.receiveIdea(sharedIdea);
    } catch (error) {
        console.error('Failed to initialize application:', error);
        // Show user-friendly error message
        const notice = document.getElementById('compatibility-notice');
        if (notice) {
            const content = notice.querySelector('.notice-content');
            if (content) {
                // Use DOM methods instead of innerHTML
                content.textContent = '';
                const heading = document.createElement('h4');
                heading.textContent = '⚠️ Initialization Error';
                const paragraph = document.createElement('p');
                paragraph.textContent = 'Failed to load the application. Please refresh the page or contact support if the issue persists.';
                content.appendChild(heading);
                content.appendChild(paragraph);
            }
            notice.classList.remove('hidden');
        }
    }
}

/** Prepares every control and shows the dashboard, all at once: a click can only come after it. */
function preparePage(this: StartupContext): void {
    this.bindEvents();
    this.initializeOpenRouterControls();
    this.initializeJevControls();
    this.initializeAIMaxTokensControls();
    this.initializeAccountSizeControls();
    this.initializeAIChat();
    this.initializeFinnhubControls();
    this.initializeSchwabControls();
    this.initMarketStatus();
    // Fetch earnings calendar once — covers all open position expiration windows
    if (this.finnhub?.apiKey && Array.isArray(this.trades) && this.trades.length > 0) {
        const openTrades = this.trades.filter(t =>
            t.status === 'Open' || t.status === 'Rolling'
        );
        const tickers = [
            ...new Set(
                openTrades
                    .map(t => String(t.ticker || ''))
                    .filter(Boolean)
            )
        ] as string[];
        const maxExpiration = openTrades
            .map(t => String(t.expirationDate || ''))
            .filter(Boolean)
            .sort()
            .slice(-1)[0];
        if (tickers.length && maxExpiration) {
            this.fetchEarningsCalendar(tickers, maxExpiration).then(() => {
                // Refresh the active positions table after earnings data is available
                // so that earnings badges appear on the DTE cells.
                this.updateActivePositionsTable();
            }).catch(() => { /* ignore fetch errors — table already rendered without badges */ });
        }
    }
    this.initializeFinnhubRateLimitControls();
    this.initializeDefaultFeeControls();
    this.initializeExternalAnalyticsControls();
    this.initializeStartupBehaviorControls();
    this.initializeSettingsPage();
    this.initializeAnnouncementBanner();
    this.setupSampleDataBannerActions();
    this.initializeDisclaimerBanner();
    this.initializeAICoachConsent();
    this.initializeSidebarToggle();
    this.initializeShareCard();
    this.updateFileNameDisplay();
    this.checkBrowserCompatibility();

    // Opened with the address of a page, for example after a reload: that page.
    const firstView = viewFromAddress(location.hash) ?? 'dashboard';
    setAddress(firstView, { replace: true });
    this.showView(firstView);
    this.watchOtherTabs();
    // Another tab may have saved while this one was starting.
    this.followOtherTab();
}

export function checkBrowserCompatibility(this: StartupContext): void {
    if (!this.supportsFileSystemAccess) {
        const notice = document.getElementById('compatibility-notice');
        if (notice) {
            notice.classList.remove('hidden');
        }
        console.log('File System Access API not supported, using fallback methods');
    }
}

export async function loadDefaultDatabase(this: StartupContext): Promise<void> {
    try {
        if (!BUILTIN_SAMPLE_DATA || !Array.isArray(BUILTIN_SAMPLE_DATA.trades)) {
            throw new Error('Built-in sample data unavailable.');
        }

        const data = JSON.parse(JSON.stringify(BUILTIN_SAMPLE_DATA));
        this.processLoadedData(data, {
            fileName: SAMPLE_DATABASE_NAME,
            source: 'default-sample'
        });
        this.currentFileHandle = null;
        this.currentFileLastModified = null;
    } catch (error) {
        console.warn('Default database not loaded:', error);
        this.trades = [];
        this.currentFileName = 'Unsaved Database';
        this.currentFileHandle = null;
        this.currentFileLastModified = null;
        this.hasUnsavedChanges = false;
        this.updateUnsavedIndicator();
        this.saveToStorage({ fileName: this.currentFileName });
        this.updateFileNameDisplay();
        this.updateDashboard();
    }
}
