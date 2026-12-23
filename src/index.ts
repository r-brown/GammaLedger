// src/index.ts — GammaLedger application entry point.
// Phase 2 (Phase F): converted from src/index.js to TypeScript.
// All module imports now use relative paths from src/. Constants and sample data
// live in dedicated modules; they are re-imported here so existing references
// inside class GammaLedger / LocalInsightsAgent / AIInsightsAgent work unchanged.

// --- Global type declarations for host-provided libraries -------------------

declare global {
    interface Window {
        tracker: GammaLedger
        // File System Access API (not yet in all TS lib versions)
        showSaveFilePicker?: (options?: Record<string, unknown>) => Promise<FileSystemFileHandle>
        showOpenFilePicker?: (options?: Record<string, unknown>) => Promise<FileSystemFileHandle[]>
    }
}
import { watchThemeChanges } from './ui/charts/chart-theme'
import {
    APP_CONFIG,
    DEFAULT_GEMINI_MODEL,
    SHARE_CARD_EXPORT_SIZE,
    DEFAULT_FINNHUB_RATE_LIMIT,
    DEFAULT_OPENROUTER_MODEL
} from './core/config.js';
import { BUILTIN_SAMPLE_DATA } from './core/sample-data.js';
import * as dates from './utils/dates.js';
import * as dom from './utils/dom.js';
import * as fmt from './utils/formatting.js';
import * as cryptoUtil from './utils/crypto.js';
import { safeLocalStorage } from './core/storage.js';
import { parseCsvRow } from './utils/import-csv.js';
import { AIInsightsAgent } from './ai/insights-agent.js';
import { gatherCoachContext } from './ai/coach-context.js';
import { getActiveLLMProvider as resolveActiveLLMProvider } from './integrations/llm/registry.js';
import type { LLMProvider, LLMProviderId } from './integrations/llm/types.js';
import type { AIStatusVariant, FinnhubState, GeminiState, JevState, OpenRouterState, QuoteEntry } from './types/integrations.js';
import * as legsModule from './trades/legs.js';
import * as legSummaryModule from './trades/leg-summary.js';
import * as lifecycleModule from './trades/lifecycle.js';
import * as enrichModule from './trades/enrich.js';
import * as pnlModule from './calculations/pnl.js';
import * as legRealizationModule from './calculations/leg-realization.js';
import * as positionsModule from './trades/positions.js';
import * as wheelModule from './trades/wheel.js';
import * as statsModule from './calculations/stats.js';
import * as assignmentStatsModule from './calculations/assignment-stats.js';
import * as monteCarloModule from './calculations/monte-carlo.js';
import * as riskModule from './trades/risk.js';
import * as spreadsModule from './trades/spreads.js';
import * as finnhubRequestsModule from './integrations/finnhub/requests.js';
import * as finnhubSettingsModule from './integrations/finnhub/settings.js';
import * as pricesModule from './integrations/finnhub/prices.js';
import * as priceRefreshModule from './integrations/finnhub/price-refresh.js';
import * as priceCellModule from './integrations/finnhub/price-cell.js';
import * as marketStatusModule from './integrations/finnhub/market-status.js';
import * as companyDataModule from './integrations/finnhub/company-data.js';
import * as schwabModule from './integrations/schwab.js';
import * as geminiIntegrationModule from './integrations/gemini.js';
import * as aiProviderModule from './integrations/ai-provider.js';
import * as openRouterIntegrationModule from './integrations/openrouter.js';
import * as jevModule from './integrations/jev.js';
import { currentDecisionEngine, getDecisionProvider as resolveDecisionProvider } from './integrations/decision/registry.js';
import type { DecisionEngine, DecisionProvider } from './integrations/decision/types.js';
import * as mcpModule from './integrations/mcp.js';
import * as defaultFeeModule from './settings/default-fee.js';
import * as accountSizeModule from './settings/account-size.js';
import * as startupBehaviorModule from './settings/startup-behavior.js';
import type { StartupBehavior } from './settings/startup-behavior.js';
import * as externalAnalyticsModule from './settings/external-analytics.js';
import * as importControlsModule from './imports/controls.js';
import * as importLogModule from './imports/log.js';
import * as importMergeModule from './imports/merge.js';
import * as importPositionKeysModule from './imports/position-keys.js';
import * as importRobinhoodModule from './imports/robinhood.js';
import * as csvOrdersModule from './imports/csv-orders.js';
import * as importSchwabModule from './imports/schwab.js';
import * as csvMapperModule from './imports/csv-mapper.js';
import * as importOfxModule from './imports/ofx.js';
import * as ofxOrdersModule from './imports/ofx-orders.js';
import * as notificationsModule from './ui/notifications.js';
import * as sidebarModule from './ui/sidebar.js';
import * as disclaimerModule from './ui/modals/disclaimer.js';
import * as aiCoachConsentModule from './ui/modals/ai-coach-consent.js';
import type { AICoachConsentState } from './ui/modals/ai-coach-consent.js';
import type { SchwabState, StockMetrics } from '@types-gl/integrations';
import * as filtersModule from './ui/filters.js';
import * as dashboardChartsModule from './ui/charts/dashboard-charts.js';
import * as cumulativePLModule from './ui/charts/cumulative-pl.js';
import type { Granularity } from '@calculations/time-buckets.js';
import * as headlineStripModule from './ui/dashboard/headline-strip.js';
import * as groupedMetricsModule from './ui/dashboard/grouped-metrics.js';
import * as concentrationModule from './ui/dashboard/concentration.js';
import * as performanceTrendModule from './ui/charts/performance-trend.js';
import { renderTickerPLChart } from './ui/charts/ticker-pl.js';
import { renderTickerPLTable } from './ui/tables/ticker-pl-table.js';
import { scopeRealizedToRange } from './ui/tables/ticker-pl-range.js';
import * as chartDestroyModule from './ui/charts/destroy.js';
import * as highlightsModule from './ui/tables/highlights.js';
import * as tradesTableModule from './ui/tables/trades-table.js';
import type { ColumnState, GridApi } from './ui/tables/ag-grid.js';
import type { AssignedGridRow } from './ui/tables/assigned-positions.js';
import type { WatchlistRow } from './ui/watchlist.js';
import type { ShareCardElements } from './ui/share-card.js';
import type { SidebarState } from './ui/sidebar.js';
import type { AIDraftImportState } from './ai/screenshot-import.js';
import type { ChatMessage } from './ai/chat.js';
import type { EnrichedTrade } from '@types-gl/trade';
import type { ToastVariant } from '@types-gl/common';
import type { LegSummary } from '@types-gl/leg-summary';
import type { Stats, TickerPLRow, TickerPLStats } from '@types-gl/stats';
import type { CreditPlaybookEntry, LegPair } from '@types-gl/credit-playbook';
import type { ImportContext, ImportLogEntry, ImportSummary, ImportSummaryDetails, ImportTransaction } from '@types-gl/imports';
import * as creditPlaybookDataModule from './ui/credit-playbook/data.js';
import * as creditPlaybookEntriesModule from './ui/credit-playbook/entries.js';
import * as creditPlaybookMetricsModule from './ui/credit-playbook/metrics.js';
import * as creditPlaybookTableModule from './ui/credit-playbook/table.js';
import * as shareCardModule from './ui/share-card.js';
import * as profitRangesModule from './ui/profit-ranges.js';
import * as aiChatModule from './ai/chat.js';
import * as screenshotImportModule from './ai/screenshot-import.js';
import * as dashboardModule from './ui/dashboard.js';
import * as persistModule from './database/persist.js';
import * as legFormModule from './trades/leg-form.js';
import * as legPasteModule from './trades/leg-paste.js';
import * as activePositionsModule from './ui/tables/active-positions.js';
import * as recentTradesModule from './ui/tables/recent-trades.js';
import * as assignedPositionsModule from './ui/tables/assigned-positions.js';
import * as creditPlaybookModule from './ui/credit-playbook/index.js';
import * as viewsModule from './ui/views.js';
import * as announcementModule from './ui/announcement.js';
import * as strategyTemplatesModule from './trades/strategy-templates.js';
import * as filterChipsModule from './ui/filter-chips.js';
import * as shortcutsModule from './ui/shortcuts.js';
import * as themeModule from './ui/theme.js';
import type { ThemePreference } from './ui/theme.js';
import * as commandPaletteModule from './ui/command-palette.js';
import { initDashboardTabs } from './ui/dashboard/tabs.js';
import * as watchlistModule from './ui/watchlist.js';
import * as askCoachModule from './ai/ask-coach.js';
import * as marketResearchModule from './ai/market-research.js';
import * as watchlistScanModule from './ai/watchlist-scan.js';
import * as settingsPageModule from './ui/settings-page.js';
import * as aiReadModule from './ai/ai-read.js';
import * as driftModule from './ai/watchlist-drift.js';

class GammaLedger {
    // --- Instance property declarations (assigned in constructor) ----------
    declare trades: EnrichedTrade[]
    declare currentView: string
    declare sortDirection: Record<string, string>
    declare charts: Record<string, { destroy(): void }>
    declare latestStats: Stats | null
    declare currentFileHandle: FileSystemFileHandle | null
    declare currentFileName: string
    declare currentFileLastModified: number | null
    declare hasUnsavedChanges: boolean
    declare supportsFileSystemAccess: boolean
    declare startupBehavior: StartupBehavior
    /** Settings section shown in the rail; kept for the session only. */
    declare settingsSection: string | null
    declare currentEditingId: string | null
    declare currentEditingTrade: Record<string, unknown> | null
    declare importControlsInitialized: boolean
    declare importLog: ImportLogEntry[]
    declare importSummary: ImportSummary | null
    declare importMergeSelection: Set<string>
    declare tradeMergeSelection: Set<string>
    declare tradesGridApi: GridApi<Record<string, unknown>> | null
    declare activePositionsGridApi: GridApi<Record<string, unknown>> | null
    declare recentTradesGridApi: GridApi<Record<string, unknown>> | null
    declare assignedPositionsGridApi: GridApi<AssignedGridRow> | null
    declare creditPlaybookGridApi: GridApi<LegPair> | null
    declare creditPlaybookGridState: { filterModel: Record<string, unknown>; columnState: ColumnState[] } | null
    declare tickerPLGridApi: GridApi<TickerPLRow> | null
    declare tradesMergeInitialized: boolean
    declare tradesMergePanelOpen: boolean
    declare currentFilteredTrades: EnrichedTrade[]
    declare currentSort: { key: string | null; direction: string }
    declare cumulativePLRange: string
    declare chartGranularity: Granularity | 'auto'
    declare disclaimerBanner: { element: HTMLDialogElement | null; agreeButton: Element | null; agreeHandler: (() => void) | null }
    declare disclaimerFadeMs: number
    declare aiCoachConsent: AICoachConsentState
    declare finnhub: FinnhubState
    declare schwab: SchwabState
    declare gemini: GeminiState
    declare aiAgent: AIInsightsAgent | null
    declare aiProvider: { active: LLMProviderId; maxOutputTokens: number }
    declare openRouter: OpenRouterState
    declare jev: JevState
    declare aiReadCache: Map<string, import('./types/ai.js').AIReadView | 'loading' | 'error'>
    declare driftCache: Map<string, import('./types/ai.js').DriftView | 'loading' | 'error'>
    declare aiReadPromiseMap: Map<string, Promise<import('./types/ai.js').AIReadView | null>>
    /** Fetch time per ticker and research kind (ms), persisted with the research cache. */
    declare researchStamps: Map<string, Partial<Record<import('./ai/market-research.js').ResearchKind, number>>>
    declare researchQuotes: Map<string, { price: number; at: number }>
    declare scanGradeCache: Map<string, import('./ai/watchlist-grade.js').ScanGrade>
    declare watchlistScanRun: AbortController | null
    declare watchlistScanHistory: import('./core/schema.js').WatchlistScanHistory | null
    declare aiChatActionHandlers: Map<string, () => void>
    declare aiChatMessages: ChatMessage[]
    declare aiChatSessionId: number
    declare aiChatPendingRequest: boolean
    declare aiChatOpen: boolean
    declare aiChatStreamFrame: number | null
    declare aiChatAbortController: AbortController | null
    declare aiChatCharts: Array<{ dispose(): void }>
    declare accountSize: number | null
    declare aiDraftImport: AIDraftImportState | null
    declare activeQuoteEntries: Map<string, QuoteEntry>
    declare assignedPositionsQuoteEntries?: Map<string, QuoteEntry>
    declare creditPlaybookQuoteEntries?: Map<string, QuoteEntry>
    declare quoteRefreshIntervalId: ReturnType<typeof setInterval> | null
    declare quotePnlRefreshTimerId: ReturnType<typeof setTimeout> | null
    declare creditPlaybookQuoteCountdownTimerId: ReturnType<typeof setInterval> | null
    declare creditPlaybookQuoteCursor: number
    declare creditPlaybookQuoteCycleKeys: Set<string>
    declare creditPlaybookQuotePauseUntil: number
    declare creditPlaybookQuoteRefreshSuppressed: boolean
    declare creditPlaybookExpandedTradeId: string | null
    declare creditPlaybookRows: LegPair[]
    declare autoRefreshIntervalMs: number
    declare quoteRefreshKeys: string[]
    declare quoteRefreshCursor: number
    declare assignedPositionsQuoteCursor: number
    declare earningsMap: Map<string, import('./types/integrations.js').EarningsCalendarEntry>
    declare dividendMap: Map<string, import('./types/integrations.js').DividendCalendarEntry>
    declare metricsCache: Map<string, StockMetrics | 'loading' | 'error'>
    declare expandedTradeId: string | null
    declare activePositionsTrades: Record<string, unknown>[]
    declare expandedRecentTradeId: string | null
    declare recentClosedTrades: Record<string, unknown>[]
    declare expandedAssignedTradeId: string | null
    declare filteredAssignmentEntries: Record<string, unknown>[]
    declare signalsCache: Map<string, import('./types/integrations.js').SignalsData | 'loading' | 'error'>
    declare metricsPromiseMap: Map<string, Promise<import('./types/integrations.js').StockMetrics | null>>
    declare signalsPromiseMap: Map<string, Promise<import('./types/integrations.js').SignalsData | null>>
    declare profileCache: Map<string, import('./types/integrations.js').CompanyProfile | 'loading' | 'error'>
    declare profilePromiseMap: Map<string, Promise<import('./types/integrations.js').CompanyProfile | null>>
    declare earningsCache: Map<string, import('./types/integrations.js').EarningsSurprise[] | 'loading' | 'error'>
    declare earningsPromiseMap: Map<string, Promise<import('./types/integrations.js').EarningsSurprise[] | null>>
    declare positionHighlightConfig: { expirationWarningDays: number; expirationCriticalDays: number }
    declare creditPlaybookStatus: string
    declare creditPlaybookStrategies: string[]
    declare creditPlaybookHorizon: string
    declare creditPlaybookSymbol: string
    declare creditPlaybookSort: { key: string; direction: string }
    declare creditPlaybookEntries: CreditPlaybookEntry[]
    declare creditPlaybookNeedsRefresh: boolean
    declare creditPlaybookInitialized: boolean
    declare creditPlaybookStrategyOptions: string[]
    declare assignedPositionsStatusFilter: string
    declare defaultFeePerContract: number | null
    declare sidebarState: SidebarState
    declare commandPaletteIndex: number
    declare watchlistGridApi: GridApi<WatchlistRow> | null
    declare expandedWatchlistTicker: string | null
    declare shareCard: ShareCardElements
    declare externalAnalyticsUrl: string
    declare watchlist: import('./types/watchlist.js').WatchlistEntry[]

    constructor() {
        this.trades = [];
        this.currentView = 'dashboard';
        this.sortDirection = {};
        this.charts = {};
            this.latestStats = null;
        this.currentFileHandle = null;
        this.currentFileName = 'Unsaved Database';
        this.currentFileLastModified = null;
        this.hasUnsavedChanges = false;
        this.supportsFileSystemAccess = 'showOpenFilePicker' in window;
        this.startupBehavior = 'cache';
        this.settingsSection = null;
        this.currentEditingId = null;
        this.currentEditingTrade = null;
        this.importControlsInitialized = false;
        this.importLog = [];
        this.importSummary = null;
        this.importMergeSelection = new Set();
        this.tradeMergeSelection = new Set();
        this.tradesGridApi = null;
        this.activePositionsGridApi = null;
        this.recentTradesGridApi = null;
        this.assignedPositionsGridApi = null;
        this.creditPlaybookGridApi = null;
        this.creditPlaybookGridState = null;
        this.tradesMergeInitialized = false;
        this.tradesMergePanelOpen = false;
        this.currentFilteredTrades = [];
        this.currentSort = {
            key: null,
            direction: 'asc'
        };
        this.earningsMap = new Map();
        this.dividendMap = new Map();
        this.watchlist = [];
        this.metricsCache = new Map();
        this.expandedTradeId = null;
        this.activePositionsTrades = [];
        this.expandedRecentTradeId = null;
        this.recentClosedTrades = [];
        this.expandedAssignedTradeId = null;
        this.filteredAssignmentEntries = [];
        this.signalsCache = new Map();
        this.metricsPromiseMap = new Map();
        this.signalsPromiseMap = new Map();
        this.profileCache = new Map();
        this.profilePromiseMap = new Map();
        this.earningsCache = new Map();
        this.earningsPromiseMap = new Map();
        this.cumulativePLRange = 'ALL';
        this.chartGranularity = 'auto';

        this.disclaimerBanner = {
            element: null,
            agreeButton: null,
            agreeHandler: null
        };
        this.disclaimerFadeMs = 280;

        this.aiCoachConsent = {
            element: null,
            panel: null,
            agreeButton: null,
            agreeHandler: null,
            dismissButtons: [],
            dismissHandlers: [],
            cancelHandler: null,
            backdropHandler: null,
            pendingAction: null,
            isVisible: false
        };

        this.finnhub = {
            apiKey: '',
            encryptionKey: null,
            cache: new Map(),
            cacheTTL: 1000 * 60, // 1 minute
            outstandingRequests: new Map(),
            scheduler: null,
            maxRequestsPerMinute: this.loadFinnhubRateLimitFromStorage(),
            timestamps: [],
            statusTimeoutId: null,
            lastStatus: null,
            elements: {},
            marketStatusTimer: null,
            marketStatusCountdownTimer: null
        };

        this.schwab = {
            vault: null,
            encryptionKey: null,
            automaticRefresh: false,
            quoteCache: new Map(),
            optionQuoteCache: new Map(),
            tradeQuoteCache: new Map(),
            timerId: null,
            refreshPromise: null,
            elements: {}
        };

        this.gemini = {
            apiKey: '',
            encryptionKey: null,
            model: DEFAULT_GEMINI_MODEL,
            statusTimeoutId: null,
            lastStatus: null,
            pendingStatus: null,
            elements: {}
        };

        this.aiProvider = {
            active: 'gemini',
            maxOutputTokens: this.loadGeminiMaxTokensFromStorage()
        };

        this.openRouter = {
            apiKey: '',
            encryptionKey: null,
            model: DEFAULT_OPENROUTER_MODEL,
            fallbackModels: [],
            jevModel: null,
            dataCollection: 'deny',
            models: null,
            modelsLoading: null,
            modelsError: null,
            statusTimeoutId: null,
            pendingStatus: null,
            elements: {}
        };

        this.jev = { reachable: true };
        this.aiReadCache = new Map();
        this.aiReadPromiseMap = new Map();
        this.driftCache = new Map();
        this.researchStamps = new Map();
        this.researchQuotes = new Map();
        this.scanGradeCache = new Map();
        this.watchlistScanRun = null;
        this.watchlistScanHistory = null;
        this.aiChatActionHandlers = new Map();

        this.aiAgent = new AIInsightsAgent(this as unknown as ConstructorParameters<typeof AIInsightsAgent>[0]);
        this.aiChatMessages = [];
        this.aiChatSessionId = Date.now();
        this.aiChatPendingRequest = false;
        this.aiChatOpen = false;
        this.aiChatStreamFrame = null;
        this.aiChatAbortController = null;
        this.aiChatCharts = [];
        this.accountSize = null;
        this.aiDraftImport = null;

        this.activeQuoteEntries = new Map();
        this.quoteRefreshIntervalId = null;
        this.quotePnlRefreshTimerId = null;
        this.creditPlaybookQuoteCountdownTimerId = null;
        this.creditPlaybookQuoteCursor = 0;
        this.creditPlaybookQuoteCycleKeys = new Set();
        this.creditPlaybookQuotePauseUntil = 0;
        this.creditPlaybookQuoteRefreshSuppressed = false;
        this.creditPlaybookExpandedTradeId = null;
        this.creditPlaybookRows = [];
        this.autoRefreshIntervalMs = this.computeAutoRefreshInterval();
        this.quoteRefreshKeys = [];
        this.quoteRefreshCursor = 0;
        this.assignedPositionsQuoteCursor = 0;

        this.positionHighlightConfig = {
            expirationWarningDays: 20,
            expirationCriticalDays: 10
        };

        this.creditPlaybookStatus = 'active';
        this.creditPlaybookStrategies = [];
        this.creditPlaybookHorizon = 'all';
        this.creditPlaybookSymbol = '';
        this.creditPlaybookSort = {
            key: 'entryDate',
            direction: 'desc'
        };
        this.creditPlaybookEntries = [];
        this.creditPlaybookNeedsRefresh = true;
        this.creditPlaybookInitialized = false;
        this.creditPlaybookStrategyOptions = [
            'Bear Call Ladder',
            'Bear Call Spread',
            'Bear Put Ladder',
            'Bear Put Spread',
            'Box Spread',
            'Bull Call Ladder',
            'Bull Call Spread',
            'Bull Put Ladder',
            'Bull Put Spread',
            'Calendar Call Spread',
            'Calendar Put Spread',
            'Calendar Straddle',
            'Calendar Strangle',
            'Call Broken Wing',
            'Call Ratio Backspread',
            'Call Ratio Spread',
            'Cash-Secured Put',
            'Collar',
            'Covered Call',
            'Covered Put',
            'Covered Short Straddle',
            'Covered Short Strangle',
            'Diagonal Call Spread',
            'Diagonal Put Spread',
            'Double Diagonal',
            'Guts',
            'Inverse Call Broken Wing',
            'Inverse Iron Butterfly',
            'Inverse Iron Condor',
            'Inverse Put Broken Wing',
            'Iron Albatross',
            'Iron Butterfly',
            'Iron Condor',
            'Jade Lizard',
            'Long Call',
            'Long Call Butterfly',
            'Long Call Condor',
            'Long Put',
            'Long Put Butterfly',
            'Long Put Condor',
            'Long Straddle',
            'Long Strangle',
            "Poor Man's Covered Call",
            'Protective Put',
            'Put Broken Wing',
            'Put Ratio Backspread',
            'Put Ratio Spread',
            'Reverse Jade Lizard',
            'Short Call',
            'Short Call Butterfly',
            'Short Call Condor',
            'Short Guts',
            'Short Put',
            'Short Put Butterfly',
            'Short Put Condor',
            'Short Straddle',
            'Short Strangle',
            'Straddle',
            'Strangle',
            'Strap',
            'Strip',
            'Synthetic Long Stock',
            'Synthetic Short Stock',
            'Synthetic Put',
            'Wheel'
        ];

        this.assignedPositionsStatusFilter = 'open';

        this.defaultFeePerContract = null; // User's default fee setting

        this.sidebarState = {
            container: null,
            sidebar: null,
            toggleButton: null,
            mediaQuery: null,
            mainContent: null,
            collapsed: false,
            preferredCollapsed: false
        };

        this.commandPaletteIndex = 0;
        this.watchlistGridApi = null;
        this.expandedWatchlistTicker = null;

        this.shareCard = {
            root: null,
            card: null,
            button: null,
            chartCanvas: null,
            chartTitle: null,
            rangeLabel: null,
            chart: null,
            metrics: { totalPL: null, winRate: null, profitFactor: null, totalROI: null },
            timestamp: null,
            exportSize: SHARE_CARD_EXPORT_SIZE
        };

        // External Analytics
        this.externalAnalyticsUrl = '';

        // currentDate is now a live getter — see get currentDate() below

        this.init();
    }

    // Always returns the actual current date so DTE and "today" references stay fresh
    get currentDate() {
        return new Date();
    }

    // Safe localStorage operations with error handling
    safeLocalStorage: typeof safeLocalStorage = safeLocalStorage;

    // Input validation utilities
    validateNumber(value: unknown, options: Record<string, unknown> = {}): number {
        const { min = -Infinity, max = Infinity, allowZero = true, defaultValue = 0 } = options;
        const num = Number(value);
        
        if (!Number.isFinite(num)) {
            return Number(defaultValue);
        }
        
        if (!allowZero && num === 0) {
            return Number(defaultValue);
        }
        
        if (num < Number(min) || num > Number(max)) {
            return Number(defaultValue);
        }
        
        return num;
    }

    validateDate(dateString: unknown): string | null {
        if (!dateString || typeof dateString !== 'string') {
            return null;
        }
        
        const date = new Date(dateString);
        return isNaN(date.getTime()) ? null : dateString;
    }

    sanitizeString(value: unknown, maxLength = 1000) { return fmt.sanitizeString(value, maxLength); }

    // Safe chart cleanup helper
    destroyChart(chart: unknown) { return chartDestroyModule.destroyChart(chart); }

    // Cleanup all resources
    cleanup() {
        this.cleanupSchwab();
        this.releaseCreditPlaybookGrid();
        // Clear all timeouts
        if (this.gemini?.statusTimeoutId) {
            clearTimeout(this.gemini.statusTimeoutId);
        }
        if (this.openRouter?.statusTimeoutId) {
            clearTimeout(this.openRouter.statusTimeoutId);
        }
        if (this.finnhub?.statusTimeoutId) {
            clearTimeout(this.finnhub.statusTimeoutId);
        }
        
        // Clear intervals
        if (this.quoteRefreshIntervalId) {
            clearInterval(this.quoteRefreshIntervalId);
            this.quoteRefreshIntervalId = null;
        }
        if (this.quotePnlRefreshTimerId) {
            clearTimeout(this.quotePnlRefreshTimerId);
            this.quotePnlRefreshTimerId = null;
        }
        if (this.creditPlaybookQuoteCountdownTimerId) {
            clearInterval(this.creditPlaybookQuoteCountdownTimerId);
            this.creditPlaybookQuoteCountdownTimerId = null;
        }
        this.creditPlaybookQuoteCursor = 0;
        this.creditPlaybookQuoteCycleKeys.clear();
        this.creditPlaybookQuotePauseUntil = 0;
        this.creditPlaybookQuoteRefreshSuppressed = false;
        
        // Destroy all charts
        Object.keys(this.charts).forEach(key => {
            this.destroyChart(this.charts[key]);
        });
        this.charts = {};
        
        // Destroy share card chart
        if (this.shareCard?.chart) {
            this.destroyChart(this.shareCard.chart);
            this.shareCard.chart = null;
        }
    }

    async init() {
        try {
            this.initializeThemeControls();
            watchThemeChanges(() => this.updateAllCharts());
            this.loadStartupBehaviorFromStorage();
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
            await this.loadGeminiConfigFromStorage();
            await this.loadOpenRouterConfigFromStorage();
            this.loadActiveAIProvider();
            this.loadAccountSizeFromStorage();
            if (this.startupBehavior === 'manual') {
                this.updateFileNameDisplay();
            } else if (!hadStoredDatabase) {
                // First run only: the sample would overwrite a stored (even empty "New Database") copy.
                await this.loadDefaultDatabase();
            } else {
                this.updateFileNameDisplay();
                this.updateDashboard();
            }
            this.bindEvents();
            this.initializeGeminiControls();
            this.initializeOpenRouterControls();
            this.initializeJevControls();
            this.initializeAIProviderControls();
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

            // Wait for DOM to be ready before updating dashboard
            setTimeout(() => {
                this.updateDashboard();
                this.showView('dashboard');
            }, 100);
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

    computeAutoRefreshInterval() {
        // Refresh interval derived directly from user's rate limit setting
        // Interval = 60 seconds / requests per minute (respects user's configured rate)
        const limit = Number(this.finnhub?.maxRequestsPerMinute) || DEFAULT_FINNHUB_RATE_LIMIT;
        return Math.ceil(60_000 / Math.max(limit, 1));
    }

    checkBrowserCompatibility() {
        if (!this.supportsFileSystemAccess) {
            const notice = document.getElementById('compatibility-notice');
            if (notice) {
                notice.classList.remove('hidden');
            }
            console.log('File System Access API not supported, using fallback methods');
        }
    }

    async loadDefaultDatabase() {
        try {
            if (!BUILTIN_SAMPLE_DATA || !Array.isArray(BUILTIN_SAMPLE_DATA.trades)) {
                throw new Error('Built-in sample data unavailable.');
            }

            const data = JSON.parse(JSON.stringify(BUILTIN_SAMPLE_DATA));
            this.processLoadedData(data, {
                fileName: 'Sample Database (Built-in)',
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

    // --- Leg helpers (delegates to src/trades/legs.js) --------------------

    normalizeLegOrderType(orderType: unknown) { return legsModule.normalizeLegOrderType(orderType); }
    mapOrderTypeToActionSide(orderType: unknown) { return legsModule.mapOrderTypeToActionSide.call(this, orderType); }
    getLegOrderDescriptor(leg: Record<string, unknown> = {}) { return legsModule.getLegOrderDescriptor.call(this, leg); }
    getLegAction(leg: Record<string, unknown> = {}) { return legsModule.getLegAction.call(this, leg); }
    getLegSide(leg: Record<string, unknown> = {}) { return legsModule.getLegSide.call(this, leg); }
    deriveOrderTypeFromActionSide(action: unknown, side: unknown) { return legsModule.deriveOrderTypeFromActionSide.call(this, action, side); }
    normalizeLegAction(action: unknown) { return legsModule.normalizeLegAction(action); }
    normalizeLegSide(side: unknown) { return legsModule.normalizeLegSide(side); }
    normalizeLegType(type: unknown) { return legsModule.normalizeLegType(type); }
    getLegMultiplier(leg: Record<string, unknown>) { return legsModule.getLegMultiplier.call(this, leg); }
    normalizeLeg(leg: Record<string, unknown>, index = 0) { return legsModule.normalizeLeg.call(this, leg, index); }
    calculateLegCashFlow(leg: Record<string, unknown>) { return legsModule.calculateLegCashFlow.call(this, leg); }

    summarizeLegs(legs: Parameters<typeof legSummaryModule.summarizeLegs>[0] = []) { return legSummaryModule.summarizeLegs.call(this, legs); }

    hasNetOpenOptionLegs(trade: Record<string, unknown> = {}) { return legSummaryModule.hasNetOpenOptionLegs.call(this, trade); }

    /**
     * Check whether a trade has any SHORT option legs that are both net-open AND not yet expired.
     * Only counts STO positions (short options) minus their matching BTC closes.
     * Long positions (BTO/LEAP) are excluded since they don't represent active coverage.
     * Used to hide "uncovered" Wheel/PMCC trades from Active Positions when all
     * short options have been closed, expired, or assigned.
     */
    hasNonExpiredOpenShortOptions(trade: Record<string, unknown> = {}) { return legSummaryModule.hasNonExpiredOpenShortOptions.call(this, trade); }

    getNetOpenOptionContracts(legs: Parameters<typeof legSummaryModule.getNetOpenOptionContracts>[0] = []) { return legSummaryModule.getNetOpenOptionContracts.call(this, legs); }

    /**
     * Calculate net open short call contracts for a trade.
     * Returns the number of short call contracts currently open (sold but not yet closed/expired).
     * Used for Wheel/PMCC coverage tracking.
     */
    getNetOpenShortCalls(legs: Parameters<typeof legSummaryModule.getNetOpenShortCalls>[0] = []) { return legSummaryModule.getNetOpenShortCalls.call(this, legs); }

    computeMaxRiskUsingFormula(trade: Record<string, unknown> = {}, summary: Record<string, unknown> | null = null) { return riskModule.computeMaxRiskUsingFormula.call(this, trade, summary); }

    formatStrikeValue(value: unknown) { return riskModule.formatStrikeValue.call(this, value); }

    derivePrimaryStrike(summary: Record<string, unknown>) { return riskModule.derivePrimaryStrike.call(this, summary); }

    getActiveStrikeForDisplay(summary: Record<string, unknown>) { return riskModule.getActiveStrikeForDisplay.call(this, summary); }

    buildStrikeDisplay(trade: Record<string, unknown>, summary: Record<string, unknown> | null = null) { return riskModule.buildStrikeDisplay.call(this, trade, summary); }

    assessRisk(trade: Record<string, unknown>, summary: Record<string, unknown>) { return riskModule.assessRisk.call(this, trade, summary); }

    // --- Formula Tooltip Data and Helpers -----------------------------------

    buildFormulaTooltipContent(trade: Record<string, unknown>, metricType: string) { return riskModule.buildFormulaTooltipContent.call(this, trade, metricType); }

    buildMaxRiskTooltip(strategyName: string, trade: Record<string, unknown>, details: Record<string, unknown>) { return riskModule.buildMaxRiskTooltip.call(this, strategyName, trade, details); }

    buildPLTooltip(trade: Record<string, unknown>, details: Record<string, unknown>) { return riskModule.buildPLTooltip.call(this, trade, details); }

    buildPLVariables(trade: Record<string, unknown>, details: Record<string, unknown>) { return riskModule.buildPLVariables.call(this, trade, details); }

    escapeHtml(text: unknown) { return dom.escapeHtml(text); }

    createFormulaIcon(trade: Record<string, unknown>, metricType: string) { return riskModule.createFormulaIcon.call(this, trade, metricType); }

    positionFormulaTooltip(wrapper: HTMLElement, tooltip: HTMLElement) { return riskModule.positionFormulaTooltip.call(this, wrapper, tooltip); }

    // --- Leg form UI helpers ---------------------------------------------

    getLegsContainer() { return legFormModule.getLegsContainer.call(this); }

    generateLegId(index = 0) { return legFormModule.generateLegId.call(this, index); }

    clearLegFormRows() { return legFormModule.clearLegFormRows.call(this); }

    getSelectedUnderlyingType(options: Parameters<typeof legFormModule.getSelectedUnderlyingType>[0] = {}) { return legFormModule.getSelectedUnderlyingType.call(this, options); }

    getDefaultMultiplierForLegType(legType: string, underlyingType = 'Stock') { return legFormModule.getDefaultMultiplierForLegType.call(this, legType, underlyingType); }

    syncLegMultiplierVisibility(row: HTMLElement, options: Parameters<typeof legFormModule.syncLegMultiplierVisibility>[1] = {}) { return legFormModule.syncLegMultiplierVisibility.call(this, row, options); }

    /**
     * Shows/hides leg form fields based on leg type.
     * For CASH (cash settlement) legs: hides strike and expiration (not applicable),
     * and updates the premium label to clarify it is the settlement amount.
     */
    syncLegTypeFieldVisibility(row: HTMLElement) { return legFormModule.syncLegTypeFieldVisibility.call(this, row); }

    applyUnderlyingTypeToLegMultipliers(options: Parameters<typeof legFormModule.applyUnderlyingTypeToLegMultipliers>[0] = {}) { return legFormModule.applyUnderlyingTypeToLegMultipliers.call(this, options); }

    renderLegForms(legs: Parameters<typeof legFormModule.renderLegForms>[0] = [], options: Parameters<typeof legFormModule.renderLegForms>[1] = {}) { return legFormModule.renderLegForms.call(this, legs, options); }

    addLegFormRow(leg: Record<string, unknown> | null = null, options: Parameters<typeof legFormModule.addLegFormRow>[1] = {}) { return legFormModule.addLegFormRow.call(this, leg, options); }

    async autoFillUnderlyingPrice(inputElement: HTMLInputElement | null) { return legFormModule.autoFillUnderlyingPrice.call(this, inputElement); }

    async autoFillUnderlyingPricesForLegs() { return legFormModule.autoFillUnderlyingPricesForLegs.call(this); }

    removeLegFormRow(row: HTMLElement) { return legFormModule.removeLegFormRow.call(this, row); }

    /**
     * Creates a closing leg from an existing leg row.
     * Pre-fills the closing action, quantity, dates, strike, and expiration.
     * User only needs to enter the premium and optionally adjust fees.
     */
    createClosingLegFromRow(sourceRow: HTMLElement) { return legFormModule.createClosingLegFromRow.call(this, sourceRow); }

    updateLegRowNumbers() { return legFormModule.updateLegRowNumbers.call(this); }

    collectLegsFromForm() { return legFormModule.collectLegsFromForm.call(this); }

    initializeLegPasteControls() { return legPasteModule.initializeLegPasteControls.call(this); }

    // Trade normalization -------------------------------------------------

    getPrimaryLeg(trade: Record<string, unknown> = {}) { return legsModule.getPrimaryLeg.call(this, trade); }

    deriveTradeTypeFromLeg(leg: Record<string, unknown> | null) { return legsModule.deriveTradeTypeFromLeg.call(this, leg); }

    deriveTradeDirectionFromLeg(leg: Record<string, unknown> | null) { return legsModule.deriveTradeDirectionFromLeg.call(this, leg); }

    getTradeType(trade: Record<string, unknown>) { return legsModule.getTradeType.call(this, trade); }

    normalizeStatus(status: unknown) { return positionsModule.normalizeStatus.call(this, status); }

    normalizeTradeStatusInput(status: unknown) { return positionsModule.normalizeTradeStatusInput.call(this, status); }

    isClosedStatus(status: unknown) { return positionsModule.isClosedStatus.call(this, status); }

    isAssignedStatus(status: unknown) { return positionsModule.isAssignedStatus.call(this, status); }

    isActiveStatus(status: unknown) { return positionsModule.isActiveStatus.call(this, status); }

    isFullyRealizedTrade(trade: Record<string, unknown>) { return positionsModule.isFullyRealizedTrade.call(this, trade); }

    isAssignmentReason(reason: unknown) { return positionsModule.isAssignmentReason.call(this, reason); }

    /**
     * Returns true when the exit reason specifically describes a cash settlement
     * (as opposed to a physical-delivery assignment).
     */

    /**
     * Returns true when the trade contains one or more CASH settlement legs.
     * Cash-settled options (VIX, SPX, NDX, etc.) record settlement proceeds
     * as a CASH-type leg rather than delivering/receiving shares.
     * Only closing-side legs (BTC / STC) are treated as settlement events.
     */
    isCashSettledTrade(trade: Record<string, unknown> = {}) { return positionsModule.isCashSettledTrade.call(this, trade); }

    getDisplayStatus(trade: Record<string, unknown> | null) { return positionsModule.getDisplayStatus.call(this, trade); }

    // DTE calculation using current date
    calculateDTE(expirationDate: string | null | undefined, trade: Parameters<typeof pnlModule.calculateDTE>[1]) { return pnlModule.calculateDTE.call(this, expirationDate, trade); }

    // Realized P&L derived from leg cash flows
    calculatePL(trade: Parameters<typeof pnlModule.calculatePL>[0]) { return pnlModule.calculatePL.call(this, trade); }

    calculateRealizedPL(trade: Parameters<typeof pnlModule.calculateRealizedPL>[0]) { return pnlModule.calculateRealizedPL.call(this, trade); }

    summarizeLegRealization(trade: Parameters<typeof legRealizationModule.summarizeLegRealization>[0]) { return legRealizationModule.summarizeLegRealization.call(this, trade); }

    // Fixed ROI calculation
    calculateROI(trade: Parameters<typeof pnlModule.calculateROI>[0]) { return pnlModule.calculateROI.call(this, trade); }

    // Fixed days held calculation
    calculateDaysHeld(trade: Parameters<typeof pnlModule.calculateDaysHeld>[0]) { return pnlModule.calculateDaysHeld.call(this, trade); }

    // Enhanced Max Risk calculation
    calculateMaxRisk(trade: Parameters<typeof pnlModule.calculateMaxRisk>[0]) { return pnlModule.calculateMaxRisk.call(this, trade); }

    getPeakCapitalAtRisk(trade: Record<string, unknown>) { return riskModule.getPeakCapitalAtRisk.call(this, trade); }

    getCapitalAtRisk(trade: Parameters<typeof pnlModule.getCapitalAtRisk>[0]) { return pnlModule.getCapitalAtRisk.call(this, trade); }

    // VERIFIED: Annualized ROI calculation
    calculateAnnualizedROI(trade: Parameters<typeof pnlModule.calculateAnnualizedROI>[0]) { return pnlModule.calculateAnnualizedROI.call(this, trade); }

    // Weekly ROI calculation: (premium_received / collateral_used) × (7 / days_held)
    calculateWeeklyROI(trade: Parameters<typeof pnlModule.calculateWeeklyROI>[0]) { return pnlModule.calculateWeeklyROI.call(this, trade); }

    // Monthly ROI calculation: (premium_received / collateral_used) × (30 / days_held)
    calculateMonthlyROI(trade: Parameters<typeof pnlModule.calculateMonthlyROI>[0]) { return pnlModule.calculateMonthlyROI.call(this, trade); }

    buildLegLifecycleKey(leg: Record<string, unknown> = {}) { return legsModule.buildLegLifecycleKey.call(this, leg); }

    getNormalizedLegOrderType(leg: Record<string, unknown> = {}) { return legsModule.getNormalizedLegOrderType.call(this, leg); }

    determineTradeLifecycleStatus(trade: Record<string, unknown>, summary: LegSummary) { return lifecycleModule.determineTradeLifecycleStatus.call(this, trade, summary); }

    enrichTradeData(trade: Record<string, unknown>) { return enrichModule.enrichTradeData.call(this, trade); }

    // Fixed date format conversion for form fields
    formatDateForInput(dateString: string | null | undefined) { return dates.formatDateForInput(dateString); }

    calculateDaysBetween(date1: string | Date, date2: string | Date) { return dates.calculateDaysBetween(date1, date2); }

    // Fixed ticker link generation using investing.com search
    generateTickerLink(ticker: unknown) { return dom.generateTickerLink(ticker); }

    createTickerElement(ticker: unknown, className = 'ticker-link', options: Parameters<typeof dom.createTickerElement>[2] = {}) { return dom.createTickerElement(ticker, className, options); }

    applyResponsiveLabels(row: Parameters<typeof dom.applyResponsiveLabels>[0], labels: string[] = []) { return dom.applyResponsiveLabels(row, labels); }

    normalizeUnderlyingType(type: unknown, options: Parameters<typeof positionsModule.normalizeUnderlyingType>[1] = {}) { return positionsModule.normalizeUnderlyingType.call(this, type, options); }
    isWheelPut(trade: Record<string, unknown> = {}) { return positionsModule.isWheelPut.call(this, trade); }

    isWheelTrade(trade: Record<string, unknown> = {}) { return positionsModule.isWheelTrade.call(this, trade); }

    isWheelOrPmccTrade(trade: Record<string, unknown> = {}) { return positionsModule.isWheelOrPmccTrade.call(this, trade); }

    isCoveredCall(trade: Record<string, unknown> = {}) { return positionsModule.isCoveredCall.call(this, trade); }

    isPmccTrade(trade: Record<string, unknown> | null = {}) { return positionsModule.isPmccTrade(trade); }

    isAssignmentTrade(trade: Record<string, unknown> = {}) { return positionsModule.isAssignmentTrade.call(this, trade); }

    /**
     * Total open stock shares currently held in a trade (BUY-OPEN minus SELL legs).
     * Used to size wheel/PMCC coverage and cost-basis math.
     */
    getTradeShortShares(trade: Record<string, unknown> = {}) { return positionsModule.getTradeShortShares.call(this, trade); }

    getTradeOpenStockShares(trade: Record<string, unknown> = {}) { return positionsModule.getTradeOpenStockShares.call(this, trade); }

    /**
     * Net-open long call contracts (BTO open minus STC close). Used as the PMCC
     * equivalent of "held shares" for coverage math: each long call covers up to
     * one short call.
     */
    getNetOpenLongCallContracts(trade: Record<string, unknown> = {}) { return positionsModule.getNetOpenLongCallContracts.call(this, trade); }

    /**
     * Coverage status for a wheel/PMCC position.
     * Returns 'covered' | 'partial' | 'uncovered' | 'n/a'.
     * - Wheel: base = open stock shares; covered when active short calls × 100 ≥ shares.
     * - PMCC: base = net-open long call contracts × 100; covered when active short
     *         calls match the long-call count.
     */
    getTradeWheelCoverage(trade: Record<string, unknown> = {}) { return positionsModule.getTradeWheelCoverage.call(this, trade); }

    /**
     * True when a wheel/PMCC trade is assigned (shares held) but coverage is not full.
     * These positions appear only in the Wheel/PMCC tracker, not in Active Trades.
     */

    /**
     * True when a trade has an assignment event in its lifecycle AND still holds
     * the assigned shares. Independent of CC coverage — covered wheels still
     * count as "assigned inventory" for tables and risk views.
     */
    hasAssignedInventory(trade: Record<string, unknown> = {}) { return wheelModule.hasAssignedInventory.call(this, trade); }

    /**
     * Lightweight per-trade cost-basis math for wheel/PMCC awaiting-coverage positions.
     * Returns shares, assignmentCostBasis, and effectiveCostBasis (cost basis after
     * subtracting net option premium collected). Used to compute unrealized P&L.
     */
    computeWheelEffectiveCostBasis(trade: Record<string, unknown> = {}) { return wheelModule.computeWheelEffectiveCostBasis.call(this, trade); }

    bindEvents() {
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

        // Global keyboard shortcuts + `?` help dialog
        this.setupKeyboardShortcuts();

        // ⌘K command palette
        this.setupCommandPalette();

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

        const aiChatToggle = document.getElementById('ai-chat-toggle');
        if (aiChatToggle) {
            aiChatToggle.addEventListener('click', () => this.toggleAIChat());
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

                const keyField = document.getElementById(this.aiProvider.active === 'openrouter' ? 'openrouter-api-key' : 'gemini-api-key');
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

    setupResponsiveFilters() { return filtersModule.setupResponsiveFilters.call(this); }

    initializeCumulativePLControls() { return cumulativePLModule.initializeCumulativePLControls.call(this); }

    setCumulativePLRange(range: string) { return cumulativePLModule.setCumulativePLRange.call(this, range); }

    syncCumulativePLControls() { return cumulativePLModule.syncCumulativePLControls.call(this); }

    resolveGranularity() { return cumulativePLModule.resolveGranularity.call(this); }

    setChartGranularity(value: Granularity | 'auto') { return cumulativePLModule.setChartGranularity.call(this, value); }

    syncGranularityControls() { return cumulativePLModule.syncGranularityControls.call(this); }

    initializeGranularityControls() { return cumulativePLModule.initializeGranularityControls.call(this); }

    initializeAssignedPositionsStatusFilter() { return dashboardModule.initializeAssignedPositionsStatusFilter.call(this); }

    setAssignedPositionsStatusFilter(status: string) { return dashboardModule.setAssignedPositionsStatusFilter.call(this, status); }

    syncAssignedPositionsStatusFilter() { return dashboardModule.syncAssignedPositionsStatusFilter.call(this); }

    setupAIChatResizeHandle() { return aiChatModule.setupAIChatResizeHandle.call(this); }

    setupAIChatDraftImport() { return screenshotImportModule.setupAIChatDraftImport.call(this); }

    initializeAIChat() { return aiChatModule.initializeAIChat.call(this); }

    toggleAIChat(forceOpen: boolean | null = null) { return aiChatModule.toggleAIChat.call(this, forceOpen); }

    async handleAIChatSubmit() { return aiChatModule.handleAIChatSubmit.call(this); }

    async handleAIQuickPrompt(prompt: string, options: { promptType?: string | null; displayText?: string | null; consent?: import('./core/consent.js').ConsentRequirement } = {}) { return aiChatModule.handleAIQuickPrompt.call(this, prompt, options); }

    async handleAIChatImageFile(file: File) { return screenshotImportModule.handleAIChatImageFile.call(this, file); }

    async extractAIDraftLegsFromScreenshot() { return screenshotImportModule.extractAIDraftLegsFromScreenshot.call(this); }

    clearAIDraftImport() { return screenshotImportModule.clearAIDraftImport.call(this); }

    renderAIDraftImport() { return screenshotImportModule.renderAIDraftImport.call(this); }

    importAIDraftTrades() { return screenshotImportModule.importAIDraftTrades.call(this); }
    applyAIDraftLegsToTradeForm() { return screenshotImportModule.applyAIDraftLegsToTradeForm.call(this); }

    appendAIChatMessage(sender: string, text: string, options: Parameters<typeof aiChatModule.appendAIChatMessage>[2] = {}) { return aiChatModule.appendAIChatMessage.call(this, sender, text, options); }

    updateAIChatStreamingMessage(id: string, text: string) { return aiChatModule.updateAIChatStreamingMessage.call(this, id, text); }

    renderAIChatMessages() { return aiChatModule.renderAIChatMessages.call(this); }

    stopAIChatRequest() { return aiChatModule.stopAIChatRequest.call(this); }

    isAIConfigured(): boolean { return askCoachModule.isAIConfigured.call(this); }

    askCoachAboutTicker(request: Parameters<typeof askCoachModule.askCoachAboutTicker>[0]) { return askCoachModule.askCoachAboutTicker.call(this, request); }
    askCoachWatchlistScan() { return watchlistScanModule.askCoachWatchlistScan.call(this); }
    recollectWatchlistData() { return watchlistScanModule.recollectWatchlistData.call(this); }
    loadWatchlistScanHistory() { return watchlistScanModule.loadWatchlistScanHistory.call(this); }
    getWatchlistScanVerdict(ticker: string) { return watchlistScanModule.getWatchlistScanVerdict.call(this, ticker); }
    hydrateMarketResearch() { return marketResearchModule.hydrateMarketResearch.call(this); }

    initializeSettingsPage() { return settingsPageModule.initializeSettingsPage.call(this); }

    openSettingsSection(sectionId: string) { return settingsPageModule.openSettingsSection.call(this, sectionId); }

    refreshSettingsStatus() { return settingsPageModule.refreshSettingsStatus.call(this); }

    hasSchwabVault(): boolean { return Boolean(safeLocalStorage.getItem(APP_CONFIG.STORAGE.SCHWAB_VAULT)); }

    requestAIRead(ticker: string) { return aiReadModule.requestAIRead.call(this, ticker); }

    getCachedAIRead(ticker: string) { return aiReadModule.getCachedAIRead.call(this, ticker); }

    getDriftMode() { return driftModule.getDriftMode.call(this); }

    checkWatchlistDrift(mode: 'auto' | 'manual') { return driftModule.checkWatchlistDrift.call(this, mode); }

    getWatchlistDrift(ticker: string) { return driftModule.getWatchlistDrift.call(this, ticker); }

    updateAIChatComposer() { return aiChatModule.updateAIChatComposer.call(this); }

    renderMarkdownToHTML(markdown = '') { return dom.renderMarkdownToHTML(markdown); }

    updateTickerPreview(ticker: string) { return viewsModule.updateTickerPreview.call(this, ticker); }

    setTodayDate() { return viewsModule.setTodayDate.call(this); }

    showView(viewName: string) { return viewsModule.showView.call(this, viewName); }

    renderWatchlistView() { return watchlistModule.renderWatchlistView.call(this); }

    addToWatchlist(ticker: unknown) { return watchlistModule.addToWatchlist.call(this, ticker); }

    removeFromWatchlist(ticker: unknown) { return watchlistModule.removeFromWatchlist.call(this, ticker); }

    updateWatchlistEntry(ticker: unknown, patch: Parameters<typeof watchlistModule.updateWatchlistEntry>[1]) { return watchlistModule.updateWatchlistEntry.call(this, ticker, patch); }

    resetAddTradeForm() { return viewsModule.resetAddTradeForm.call(this); }

    parseDecimal(value: unknown, defaultValue: number, options?: Parameters<typeof fmt.parseDecimal>[2]): number
    parseDecimal(value: unknown, defaultValue?: number | null, options?: Parameters<typeof fmt.parseDecimal>[2]): number | null
    parseDecimal(value: unknown, defaultValue: number | null = null, options: Parameters<typeof fmt.parseDecimal>[2] = {}) { return fmt.parseDecimal(value, defaultValue, options); }

    parseDateValue(value: unknown) { return dates.parseDateValue(value); }

    parseInteger(value: unknown, defaultValue: number, options?: Parameters<typeof fmt.parseInteger>[2]): number
    parseInteger(value: unknown, defaultValue?: number | null, options?: Parameters<typeof fmt.parseInteger>[2]): number | null
    parseInteger(value: unknown, defaultValue: number | null = null, options: Parameters<typeof fmt.parseInteger>[2] = {}) { return fmt.parseInteger(value, defaultValue, options); }

    parseExitPrice(exitPriceValue: unknown) { return fmt.parseExitPrice(exitPriceValue); }

    // FIXED: Handle trade submission for both new and edited trades
    handleTradeSubmit() { return viewsModule.handleTradeSubmit.call(this); }

    updateTrade(tradeData: Parameters<typeof viewsModule.updateTrade>[0]) { return viewsModule.updateTrade.call(this, tradeData); }

    updateDashboard() { return dashboardModule.updateDashboard.call(this); }

    calculateAdvancedStats() { return statsModule.calculateAdvancedStats.call(this); }

    calculateAssignmentStats(assignedTrades: Parameters<typeof assignmentStatsModule.calculateAssignmentStats>[0]) { return assignmentStatsModule.calculateAssignmentStats.call(this, assignedTrades); }

    calculateTickerPerformance(trades: Parameters<typeof statsModule.calculateTickerPerformance>[0] = []) { return statsModule.calculateTickerPerformance.call(this, trades); }

    updateActivePositionsTable(openTrades?: Record<string, unknown>[]) { return activePositionsModule.updateActivePositionsTable.call(this, openTrades); }

    updateRecentTradesTable(closedTrades?: Parameters<typeof recentTradesModule.updateRecentTradesTable>[0], activeCount?: number) { return recentTradesModule.updateRecentTradesTable.call(this, closedTrades, activeCount); }

    updateAssignedPositionsTable() { return assignedPositionsModule.updateAssignedPositionsTable.call(this); }

    refreshAssignedPositionsQuotes(options: Parameters<typeof priceRefreshModule.refreshAssignedPositionsQuotes>[0] = {}) { return priceRefreshModule.refreshAssignedPositionsQuotes.call(this, options); }

    updateAssignedPositionMetrics(entry: Record<string, unknown>, quote: Record<string, unknown>) { return assignedPositionsModule.updateAssignedPositionMetrics.call(this, entry, quote); }

    initializeCreditPlaybookControls() { return creditPlaybookModule.initializeCreditPlaybookControls.call(this); }

    syncCreditPlaybookStatusControls() { return creditPlaybookModule.syncCreditPlaybookStatusControls.call(this); }

    syncCreditPlaybookStrategyControls() { return creditPlaybookModule.syncCreditPlaybookStrategyControls.call(this); }

    syncCreditPlaybookQuoteRefreshStatus() { return creditPlaybookModule.syncCreditPlaybookQuoteRefreshStatus.call(this); }

    setCreditPlaybookStatus(status: string) { return creditPlaybookModule.setCreditPlaybookStatus.call(this, status); }

    normalizeCreditPlaybookStrategyValue(strategy: string) { return creditPlaybookModule.normalizeCreditPlaybookStrategyValue.call(this, strategy); }

    setCreditPlaybookStrategies(strategies: string[] | null) { return creditPlaybookModule.setCreditPlaybookStrategies.call(this, strategies); }

    setCreditPlaybookStrategy(strategy: string | null) { return creditPlaybookModule.setCreditPlaybookStrategy.call(this, strategy); }

    setCreditPlaybookHorizon(horizon: string) { return creditPlaybookModule.setCreditPlaybookHorizon.call(this, horizon); }

    setCreditPlaybookSymbol(symbol: string) { return creditPlaybookModule.setCreditPlaybookSymbol.call(this, symbol); }

    updateCreditPlaybookView() { return creditPlaybookModule.updateCreditPlaybookView.call(this); }

    getCreditPlaybookEntries() { return creditPlaybookModule.getCreditPlaybookEntries.call(this); }

    isCreditStrategyTrade(trade: Parameters<typeof creditPlaybookEntriesModule.isCreditStrategyTrade>[0] = {}) { return creditPlaybookEntriesModule.isCreditStrategyTrade.call(this, trade); }

    mapCreditTradeToEntry(trade: Parameters<typeof creditPlaybookEntriesModule.mapCreditTradeToEntry>[0] = {}) { return creditPlaybookEntriesModule.mapCreditTradeToEntry.call(this, trade); }

    resolveCreditPlaybookOpenedAt(trade: Parameters<typeof creditPlaybookEntriesModule.resolveCreditPlaybookOpenedAt>[0] = {}, summary: Record<string, unknown> = {}) { return creditPlaybookEntriesModule.resolveCreditPlaybookOpenedAt.call(this, trade, summary); }

    deriveCreditPlaybookPrice(trade: Parameters<typeof creditPlaybookEntriesModule.deriveCreditPlaybookPrice>[0] = {}) { return creditPlaybookEntriesModule.deriveCreditPlaybookPrice.call(this, trade); }

    filterCreditPlaybookEntries(entries: Parameters<typeof creditPlaybookEntriesModule.filterCreditPlaybookEntries>[0] = []) { return creditPlaybookEntriesModule.filterCreditPlaybookEntries.call(this, entries); }

    filterCreditPlaybookLegPairs(legPairs: Parameters<typeof creditPlaybookEntriesModule.filterCreditPlaybookLegPairs>[0] = []) { return creditPlaybookEntriesModule.filterCreditPlaybookLegPairs.call(this, legPairs); }

    applyCreditPlaybookSort(entries: Parameters<typeof creditPlaybookEntriesModule.applyCreditPlaybookSort>[0] = []) { return creditPlaybookEntriesModule.applyCreditPlaybookSort.call(this, entries); }

    applyCreditPlaybookSortToLegPairs(legPairs: Parameters<typeof creditPlaybookEntriesModule.applyCreditPlaybookSortToLegPairs>[0] = []) { return creditPlaybookEntriesModule.applyCreditPlaybookSortToLegPairs.call(this, legPairs); }

    applyCreditPlaybookSortIndicators() { return creditPlaybookTableModule.applyCreditPlaybookSortIndicators.call(this); }

    renderCreditPlaybookMetrics(legPairs: Parameters<typeof creditPlaybookMetricsModule.renderCreditPlaybookMetrics>[0] = []) { return creditPlaybookMetricsModule.renderCreditPlaybookMetrics.call(this, legPairs); }

    renderCreditPlaybookTableFromLegPairs(legPairs: Parameters<typeof creditPlaybookTableModule.renderCreditPlaybookTableFromLegPairs>[0] = []) { return creditPlaybookTableModule.renderCreditPlaybookTableFromLegPairs.call(this, legPairs); }

    releaseCreditPlaybookGrid() { return creditPlaybookTableModule.releaseCreditPlaybookGrid.call(this); }

    extractCreditPlaybookLegPairs(entries: Parameters<typeof creditPlaybookDataModule.extractCreditPlaybookLegPairs>[0] = []) { return creditPlaybookDataModule.extractCreditPlaybookLegPairs.call(this, entries); }

    extractSpreadPair(trade: Record<string, unknown>, legs: Record<string, unknown>[], now: Date, pairs: Parameters<typeof spreadsModule.extractSpreadPair>[3]) { return spreadsModule.extractSpreadPair.call(this, trade, legs, now, pairs); }

    extractRolledSpread(trade: Record<string, unknown>, allLegs: Record<string, unknown>[], now: Date, pairs: Parameters<typeof spreadsModule.extractRolledSpread>[3]) { return spreadsModule.extractRolledSpread.call(this, trade, allLegs, now, pairs); }

    extractSingleSpread(trade: Record<string, unknown>, groupLegs: Record<string, unknown>[], expiration: string, now: Date, pairs: Parameters<typeof spreadsModule.extractSingleSpread>[4]) { return spreadsModule.extractSingleSpread.call(this, trade, groupLegs, expiration, now, pairs); }

    extractIndividualLegPairs(trade: Record<string, unknown>, legs: Record<string, unknown>[], now: Date, pairs: Parameters<typeof spreadsModule.extractIndividualLegPairs>[3]) { return spreadsModule.extractIndividualLegPairs.call(this, trade, legs, now, pairs); }

    detectRollChain(sortedLegs: Record<string, unknown>[]) { return spreadsModule.detectRollChain.call(this, sortedLegs); }

    extractRolledPositionAcrossStrikes(trade: Record<string, unknown>, allLegs: Record<string, unknown>[], type: string, now: Date, pairs: Parameters<typeof spreadsModule.extractRolledPositionAcrossStrikes>[4]) { return spreadsModule.extractRolledPositionAcrossStrikes.call(this, trade, allLegs, type, now, pairs); }

    extractRolledPosition(trade: Record<string, unknown>, allLegs: Record<string, unknown>[], strike: number, type: string, now: Date, pairs: Parameters<typeof spreadsModule.extractRolledPosition>[5]) { return spreadsModule.extractRolledPosition.call(this, trade, allLegs, strike, type, now, pairs); }

    extractSingleLegPair(trade: Record<string, unknown>, groupLegs: Record<string, unknown>[], strike: number, type: string, expiration: string, now: Date, pairs: Parameters<typeof spreadsModule.extractSingleLegPair>[6]) { return spreadsModule.extractSingleLegPair.call(this, trade, groupLegs, strike, type, expiration, now, pairs); }

    renderCreditPlaybookDetailCell(cell: Parameters<typeof creditPlaybookTableModule.renderCreditPlaybookDetailCell>[0], entry: Parameters<typeof creditPlaybookTableModule.renderCreditPlaybookDetailCell>[1]) { return creditPlaybookTableModule.renderCreditPlaybookDetailCell.call(this, cell, entry); }

    createCreditStage(label: string, variant = 'default') { return creditPlaybookTableModule.createCreditStage.call(this, label, variant); }

    sortCreditPlaybook(sortKey: string) { return creditPlaybookDataModule.sortCreditPlaybook.call(this, sortKey); }

    updateAllCharts() { return dashboardChartsModule.updateAllCharts.call(this); }

    updatePerformanceGauges() { return dashboardChartsModule.updatePerformanceGauges.call(this); }

    renderRatioGauge(options: Parameters<typeof dashboardChartsModule.renderRatioGauge>[0]) { return dashboardChartsModule.renderRatioGauge.call(this, options); }

    updateCommissionImpactChart() { return dashboardChartsModule.updateCommissionImpactChart.call(this); }

    scopeRealizedToRange(rows: TickerPLRow[]) { return scopeRealizedToRange.call(this, rows); }

    /** Stats with the per-ticker rows scoped to the active range. Realized is
     *  filtered leg-level; unrealized is left alone (no historical marks). */
    tickerPLStatsForRange(stats: Stats | null): TickerPLStats {
        const source = stats ?? this.latestStats;
        if (!source) {
            return { tickerPL: [] };
        }
        return { ...source, tickerPL: this.scopeRealizedToRange(source.tickerPL ?? []) };
    }

    renderTickerPLChart(stats: Stats | null = null) { return renderTickerPLChart.call(this, this.tickerPLStatsForRange(stats)); }

    renderTickerPLTable(stats: Stats | null = null) { return renderTickerPLTable.call(this, this.tickerPLStatsForRange(stats)); }

    /** Chart/Table switch inside the Ticker P&L analytics panel. Idempotent. */
    initTickerPLToggle() {
        const controls = document.getElementById('tickerpl-view-toggle');
        if (!controls || controls.dataset.initialized === 'true') {
            return;
        }
        controls.addEventListener('click', (event) => {
            const target = event.target instanceof HTMLElement
                ? event.target.closest<HTMLElement>('button[data-tickerpl-view]')
                : null;
            if (!target) {
                return;
            }
            const view = target.dataset.tickerplView;
            controls.querySelectorAll<HTMLElement>('button[data-tickerpl-view]').forEach(button => {
                const active = button.dataset.tickerplView === view;
                button.classList.toggle('is-active', active);
                button.setAttribute('aria-pressed', String(active));
            });
            document.querySelectorAll<HTMLElement>('[data-tickerpl-panel]').forEach(panel => {
                panel.hidden = panel.dataset.tickerplPanel !== view;
            });
            if (view === 'table') {
                this.renderTickerPLTable();
            } else {
                this.renderTickerPLChart();
            }
        });
        controls.dataset.initialized = 'true';
    }

    updateTimeInTradeChart() { return dashboardChartsModule.updateTimeInTradeChart.call(this); }

    updateMonteCarloChart() { return dashboardChartsModule.updateMonteCarloChart.call(this); }

    generateMonteCarloProjection(dailyReturns: number[] = [], options: Parameters<typeof monteCarloModule.generateMonteCarloProjection>[1] = {}) { return monteCarloModule.generateMonteCarloProjection(dailyReturns, options); }

    initializeGeminiControls() { return geminiIntegrationModule.initializeGeminiControls.call(this); }

    async loadOpenRouterConfigFromStorage() { return openRouterIntegrationModule.loadOpenRouterConfigFromStorage.call(this); }

    initializeOpenRouterControls() { return openRouterIntegrationModule.initializeOpenRouterControls.call(this); }

    initializeJevControls() { return jevModule.initializeJevControls.call(this); }

    refreshJevStatus() { return jevModule.refreshJevStatus.call(this); }

    /** Typed-decision engine for AI Read / thesis drift (spec D3); null = none allowed. */
    getDecisionProvider(): DecisionProvider | null { return resolveDecisionProvider(this); }

    getDecisionEngine(): DecisionEngine | null { return currentDecisionEngine(this); }

    isAIDecisionAvailable(): boolean { return this.getDecisionEngine() !== null; }

    onJevUnreachable() { this.refreshJevStatus(); }

    /**
     * Repaints the AI surfaces that consent unlocks, without rebuilding the grids (a rebuild would
     * collapse the panel the user just asked from). Open panels pick the verdict up on next expand.
     */
    refreshAIDecisionViews() {
        this.refreshJevStatus();
        const showAsk = this.isAIConfigured();
        for (const api of [this.activePositionsGridApi, this.tradesGridApi, this.watchlistGridApi] as Array<{ setColumnsVisible?(keys: string[], visible: boolean): void; isDestroyed?(): boolean } | null>) {
            if (api && !api.isDestroyed?.()) api.setColumnsVisible?.(['askCoach'], showAsk);
        }
    }

    updateOpenRouterStatus(message: string, variant: AIStatusVariant = 'neutral', autoClearMs = 0) { return openRouterIntegrationModule.updateOpenRouterStatus.call(this, message, variant, autoClearMs); }

    async ensureOpenRouterModels() { return openRouterIntegrationModule.ensureOpenRouterModels.call(this); }

    renderOpenRouterModelOptions() { return openRouterIntegrationModule.renderOpenRouterModelOptions.call(this); }

    loadActiveAIProvider() { return aiProviderModule.loadActiveAIProvider.call(this); }

    loadAccountSizeFromStorage() { return accountSizeModule.loadAccountSizeFromStorage.call(this); }

    initializeAccountSizeControls() { return accountSizeModule.initializeAccountSizeControls.call(this); }

    setActiveAIProvider(active: Parameters<typeof aiProviderModule.setActiveAIProvider>[0]) { return aiProviderModule.setActiveAIProvider.call(this, active); }

    renderAIProviderSelector() { return aiProviderModule.renderAIProviderSelector.call(this); }

    initializeAIProviderControls() { return aiProviderModule.initializeAIProviderControls.call(this); }

    initializeGeminiMaxTokensControls() { return geminiIntegrationModule.initializeGeminiMaxTokensControls.call(this); }

    updateGeminiTokensStatus(element: HTMLElement | null, message: string | null = null, variant: AIStatusVariant = 'neutral') { return geminiIntegrationModule.updateGeminiTokensStatus.call(this, element, message, variant); }

    syncGeminiControlsFromState(options: Parameters<typeof geminiIntegrationModule.syncGeminiControlsFromState>[0] = {}) { return geminiIntegrationModule.syncGeminiControlsFromState.call(this, options); }

    flushPendingGeminiStatus() { return geminiIntegrationModule.flushPendingGeminiStatus.call(this); }

    updateAIChatHeader() { return aiChatModule.updateAIChatHeader.call(this); }

    updateGeminiStatus(message: string, variant: AIStatusVariant = 'neutral', autoClearMs = 0) { return geminiIntegrationModule.updateGeminiStatus.call(this, message, variant, autoClearMs); }

    setGeminiApiKey(value: string, options: Parameters<typeof geminiIntegrationModule.setGeminiApiKey>[1] = {}) { return geminiIntegrationModule.setGeminiApiKey.call(this, value, options); }

    setGeminiModel(value: string) { return geminiIntegrationModule.setGeminiModel.call(this, value); }

    async loadGeminiConfigFromStorage() { return geminiIntegrationModule.loadGeminiConfigFromStorage.call(this); }

    saveGeminiConfigToStorage(options: Parameters<typeof geminiIntegrationModule.saveGeminiConfigToStorage>[0] = {}) { return geminiIntegrationModule.saveGeminiConfigToStorage.call(this, options); }

    removeGeminiEncryptionKey() { return geminiIntegrationModule.removeGeminiEncryptionKey.call(this); }

    async ensureGeminiEncryptionKey(cryptoApi = this.getCrypto()) { return geminiIntegrationModule.ensureGeminiEncryptionKey.call(this, cryptoApi); }

    async encryptAndStoreGeminiApiKey(cryptoApi = this.getCrypto()) { return geminiIntegrationModule.encryptAndStoreGeminiApiKey.call(this, cryptoApi); }

    initializeFinnhubControls() { return finnhubSettingsModule.initializeFinnhubControls.call(this); }

    async loadSchwabConfigFromStorage() { return schwabModule.loadSchwabConfigFromStorage.call(this); }

    initializeSchwabControls() { return schwabModule.initializeSchwabControls.call(this); }

    async getSchwabUnderlyingQuote(ticker: string, forceRefresh = false) { return schwabModule.getSchwabUnderlyingQuote.call(this, ticker, forceRefresh); }

    async refreshSchwabMarketData(options: Parameters<typeof schwabModule.refreshSchwabMarketData>[0] = {}) { return schwabModule.refreshSchwabMarketData.call(this, options); }

    getSchwabLastQuoteAt() { return schwabModule.getSchwabLastQuoteAt.call(this); }

    isSchwabQuoteStale(capturedAt: string) { return schwabModule.isSchwabQuoteStale(capturedAt); }

    scheduleSchwabAutoRefresh() { return schwabModule.scheduleSchwabAutoRefresh.call(this); }

    renderSchwabTradeQuoteCell(cell: HTMLElement, trade: Record<string, unknown>) { return schwabModule.renderSchwabTradeQuoteCell.call(this, cell, trade); }

    getSchwabTradeQuoteKey(trade: Record<string, unknown>) { return schwabModule.getSchwabTradeQuoteKey(trade); }

    cleanupSchwab() { return schwabModule.cleanupSchwab.call(this); }

    initializeFinnhubRateLimitControls() { return finnhubSettingsModule.initializeFinnhubRateLimitControls.call(this); }

    updateFinnhubRateStatus(element: HTMLElement | null, message: string | null = null, variant: AIStatusVariant = 'neutral') { return finnhubSettingsModule.updateFinnhubRateStatus.call(this, element, message, variant); }

    initializeDefaultFeeControls() { return defaultFeeModule.initializeDefaultFeeControls.call(this); }

    loadDefaultFeeFromStorage() { return defaultFeeModule.loadDefaultFeeFromStorage.call(this); }

    saveDefaultFeeToStorage() { return defaultFeeModule.saveDefaultFeeToStorage.call(this); }

    removeDefaultFeeFromStorage() { return defaultFeeModule.removeDefaultFeeFromStorage.call(this); }

    initializeStartupBehaviorControls() { return startupBehaviorModule.initializeStartupBehaviorControls.call(this); }

    loadStartupBehaviorFromStorage() { return startupBehaviorModule.loadStartupBehaviorFromStorage.call(this); }

    saveStartupBehaviorToStorage() { return startupBehaviorModule.saveStartupBehaviorToStorage.call(this); }

    // src/settings/external-analytics.ts
    initializeExternalAnalyticsControls() { return externalAnalyticsModule.initializeExternalAnalyticsControls.call(this); }
    loadExternalAnalyticsFromStorage() { return externalAnalyticsModule.loadExternalAnalyticsFromStorage.call(this); }
    saveExternalAnalyticsToStorage() { return externalAnalyticsModule.saveExternalAnalyticsToStorage.call(this); }
    removeExternalAnalyticsFromStorage() { return externalAnalyticsModule.removeExternalAnalyticsFromStorage.call(this); }
    updateExternalAnalyticsStatus(element: HTMLElement | null, message?: string | null, variant?: string, duration?: number) { return externalAnalyticsModule.updateExternalAnalyticsStatus.call(this, element, message, variant, duration); }

    // Finnhub rate limit storage methods
    loadFinnhubRateLimitFromStorage() { return finnhubSettingsModule.loadFinnhubRateLimitFromStorage.call(this); }

    saveFinnhubRateLimitToStorage() { return finnhubSettingsModule.saveFinnhubRateLimitToStorage.call(this); }

    removeFinnhubRateLimitFromStorage() { return finnhubSettingsModule.removeFinnhubRateLimitFromStorage.call(this); }

    // Gemini max tokens storage methods
    loadGeminiMaxTokensFromStorage() { return geminiIntegrationModule.loadGeminiMaxTokensFromStorage.call(this); }

    saveGeminiMaxTokensToStorage() { return geminiIntegrationModule.saveGeminiMaxTokensToStorage.call(this); }

    removeGeminiMaxTokensFromStorage() { return geminiIntegrationModule.removeGeminiMaxTokensFromStorage.call(this); }

    updateDefaultFeeStatus(element: HTMLElement | null, message: string | null = null, variant = 'neutral', duration = 4000) { return defaultFeeModule.updateDefaultFeeStatus.call(this, element, message, variant, duration); }

    /**
     * Get the default fee for a leg based on quantity.
     * Returns the total fee (defaultFeePerContract * quantity) or null if not set.
     */
    getDefaultFeeForQuantity(quantity = 1) { return defaultFeeModule.getDefaultFeeForQuantity.call(this, quantity); }

    buildStrategyTemplateLegs(strategy: string) { return strategyTemplatesModule.buildStrategyTemplateLegs.call(this, strategy); }

    setupStrategyPicker() { return strategyTemplatesModule.setupStrategyPicker.call(this); }

    initializeAnnouncementBanner() { return announcementModule.initializeAnnouncementBanner.call(this); }

    updateSampleDataBanner() { return announcementModule.updateSampleDataBanner.call(this); }

    setupSampleDataBannerActions() { return announcementModule.setupSampleDataBannerActions.call(this); }

    initializeDisclaimerBanner() { return disclaimerModule.initializeDisclaimerBanner.call(this); }

    showDisclaimerBanner() { return disclaimerModule.showDisclaimerBanner.call(this); }

    hideDisclaimerBanner(options: Parameters<typeof disclaimerModule.hideDisclaimerBanner>[0] = {}) { return disclaimerModule.hideDisclaimerBanner.call(this, options); }

    acceptDisclaimer() { return disclaimerModule.acceptDisclaimer.call(this); }

    getDisclaimerAcceptance() { return disclaimerModule.getDisclaimerAcceptance.call(this); }

    setDisclaimerAcceptance(value: string | null) { return disclaimerModule.setDisclaimerAcceptance.call(this, value); }

    initializeAICoachConsent() { return aiCoachConsentModule.initializeAICoachConsent.call(this); }

    showAICoachConsent() { return aiCoachConsentModule.showAICoachConsent.call(this); }

    hideAICoachConsent(options: Parameters<typeof aiCoachConsentModule.hideAICoachConsent>[0] = {}) { return aiCoachConsentModule.hideAICoachConsent.call(this, options); }

    promptAICoachConsent(nextAction: Parameters<typeof aiCoachConsentModule.promptAICoachConsent>[0] = null, requirement = undefined) { return aiCoachConsentModule.promptAICoachConsent.call(this, nextAction, requirement); }

    acceptAICoachConsent() {
        aiCoachConsentModule.acceptAICoachConsent.call(this);
        // Consent v2 unlocks the passive AI views (verdict pill, thesis drift): repaint them.
        this.refreshAIDecisionViews();
    }

    cancelAICoachConsent() { return aiCoachConsentModule.cancelAICoachConsent.call(this); }

    hasAICoachConsent(requirement = undefined) { return aiCoachConsentModule.hasAICoachConsent.call(this, requirement); }

    getAIChatDisplayName() { return aiProviderModule.getAIChatDisplayName.call(this); }

    getActiveLLMProvider(): LLMProvider { return resolveActiveLLMProvider(this); }

    buildCoachContext(): string { return gatherCoachContext.call(this); }

    getAICoachConsent() { return aiCoachConsentModule.getAICoachConsent.call(this); }

    setAICoachConsent(value: Parameters<typeof aiCoachConsentModule.setAICoachConsent>[0]) { return aiCoachConsentModule.setAICoachConsent.call(this, value); }

    initializeThemeControls() { return themeModule.initializeThemeControls.call(this); }

    setThemePreference(pref: ThemePreference) { return themeModule.setThemePreference.call(this, pref); }

    initializeSidebarToggle() { return sidebarModule.initializeSidebarToggle.call(this); }

    getSidebarCollapsedPreference() { return sidebarModule.getSidebarCollapsedPreference.call(this); }

    setSidebarCollapsedPreference(collapsed: boolean) { return sidebarModule.setSidebarCollapsedPreference.call(this, collapsed); }

    setSidebarCollapsed(collapsed: boolean, options: Parameters<typeof sidebarModule.setSidebarCollapsed>[1] = {}) { return sidebarModule.setSidebarCollapsed.call(this, collapsed, options); }

    initializeShareCard() { return shareCardModule.initializeShareCard.call(this); }

    normalizeCumulativePLRange(range: unknown) { return profitRangesModule.normalizeCumulativePLRange.call(this, range); }

    getCumulativePLRangeLabel(range = this.cumulativePLRange) { return profitRangesModule.getCumulativePLRangeLabel.call(this, range); }

    getClosedTradesInRange(range = this.cumulativePLRange) { return profitRangesModule.getClosedTradesInRange.call(this, range); }

    getCumulativePLRangeWindow(range: string) { return profitRangesModule.getCumulativePLRangeWindow.call(this, range); }

    updateShareCardRangeLabel(range = this.cumulativePLRange) { return shareCardModule.updateShareCardRangeLabel.call(this, range); }

    computeCumulativePLSeries(range = this.cumulativePLRange) { return profitRangesModule.computeCumulativePLSeries.call(this, range); }

    updateShareCard(stats: Parameters<typeof shareCardModule.updateShareCard>[0]) { return shareCardModule.updateShareCard.call(this, stats); }

    refreshShareCardChart() { return shareCardModule.refreshShareCardChart.call(this); }

    async waitForShareCardChartRender() { return shareCardModule.waitForShareCardChartRender.call(this); }

    async downloadShareCard() { return shareCardModule.downloadShareCard.call(this); }

    updateFinnhubStatus(message: string, variant: AIStatusVariant = 'neutral', autoClearMs = 0) { return finnhubSettingsModule.updateFinnhubStatus.call(this, message, variant, autoClearMs); }

    setFinnhubApiKey(value: string, options: Parameters<typeof finnhubSettingsModule.setFinnhubApiKey>[1] = {}) { return finnhubSettingsModule.setFinnhubApiKey.call(this, value, options); }

    getFinnhubStorageKey() { return finnhubSettingsModule.getFinnhubStorageKey.call(this); }

    async loadFinnhubConfigFromStorage() { return finnhubSettingsModule.loadFinnhubConfigFromStorage.call(this); }

    saveFinnhubConfigToStorage() { return finnhubSettingsModule.saveFinnhubConfigToStorage.call(this); }

    removeFinnhubConfigFromStorage() { return finnhubSettingsModule.removeFinnhubConfigFromStorage.call(this); }

    arrayBufferToBase64(buffer: Parameters<typeof cryptoUtil.arrayBufferToBase64>[0]) { return cryptoUtil.arrayBufferToBase64(buffer); }

    base64ToArrayBuffer(base64: string) { return cryptoUtil.base64ToArrayBuffer(base64); }

    getFinnhubSecretStorageKey() { return finnhubSettingsModule.getFinnhubSecretStorageKey.call(this); }

    async ensureFinnhubEncryptionKey(cryptoApi = this.getCrypto()) { return finnhubSettingsModule.ensureFinnhubEncryptionKey.call(this, cryptoApi); }

    async encryptString(plainText: string, cryptoApi: Parameters<typeof cryptoUtil.encryptString>[1], cryptoKey: Parameters<typeof cryptoUtil.encryptString>[2]) { return cryptoUtil.encryptString(plainText, cryptoApi, cryptoKey); }

    getCrypto() { return cryptoUtil.getCrypto(); }

    async decryptString(payload: Parameters<typeof cryptoUtil.decryptString>[0], cryptoApi: Parameters<typeof cryptoUtil.decryptString>[1], cryptoKey: Parameters<typeof cryptoUtil.decryptString>[2]) { return cryptoUtil.decryptString(payload, cryptoApi, cryptoKey); }

    async encryptAndStoreFinnhubApiKey(cryptoApi = this.getCrypto()) { return finnhubSettingsModule.encryptAndStoreFinnhubApiKey.call(this, cryptoApi); }

    getQuoteEntryKey(trade: Parameters<typeof priceRefreshModule.getQuoteEntryKey>[0]) { return priceRefreshModule.getQuoteEntryKey.call(this, trade); }

    rebuildQuoteRefreshSchedule() { return priceRefreshModule.rebuildQuoteRefreshSchedule.call(this); }

    startQuoteAutoRefreshIfNeeded() { return priceRefreshModule.startQuoteAutoRefreshIfNeeded.call(this); }

    stopQuoteAutoRefresh() { return priceRefreshModule.stopQuoteAutoRefresh.call(this); }

    /**
     * Recalculates and restarts the quote auto-refresh with the current rate limit.
     * Called when the Finnhub rate limit setting is changed.
     */
    restartQuoteRefreshWithNewRate() { return priceRefreshModule.restartQuoteRefreshWithNewRate.call(this); }

    refreshActivePositionsQuotes(options: Parameters<typeof priceRefreshModule.refreshActivePositionsQuotes>[0] = {}) { return priceRefreshModule.refreshActivePositionsQuotes.call(this, options); }

    refreshCreditPlaybookQuotes(options: Parameters<typeof priceRefreshModule.refreshCreditPlaybookQuotes>[0] = {}) { return priceRefreshModule.refreshCreditPlaybookQuotes.call(this, options); }

    populateQuoteCell(cell: HTMLElement | null, trade: Parameters<typeof priceCellModule.populateQuoteCell>[1], row: HTMLElement | null, options: Parameters<typeof priceCellModule.populateQuoteCell>[3] = {}) { return priceCellModule.populateQuoteCell.call(this, cell, trade, row, options); }

    renderQuoteValue(cell: HTMLElement | null, row: HTMLElement | null, trade: Parameters<typeof priceCellModule.renderQuoteValue>[2], quote: Parameters<typeof priceCellModule.renderQuoteValue>[3]) { return priceCellModule.renderQuoteValue.call(this, cell, row, trade, quote); }

    getQuoteChangePercent(quote: Parameters<typeof priceCellModule.getQuoteChangePercent>[0]) { return priceCellModule.getQuoteChangePercent(quote); }

    getQuoteChangeValue(quote: Parameters<typeof priceCellModule.getQuoteChangeValue>[0]) { return priceCellModule.getQuoteChangeValue(quote); }

    setQuoteCellError(cell: HTMLElement | null, row: HTMLElement | null, trade: Parameters<typeof priceCellModule.setQuoteCellError>[2], message: string) { return priceCellModule.setQuoteCellError.call(this, cell, row, trade, message); }

    getQuoteErrorMessage(error: unknown) { return pricesModule.getQuoteErrorMessage.call(this, error); }

    getCachedQuote(ticker: string) { return pricesModule.getCachedQuote.call(this, ticker); }

    setCachedQuote(ticker: string, value: Parameters<typeof pricesModule.setCachedQuote>[1]) { return pricesModule.setCachedQuote.call(this, ticker, value); }

    async getCurrentPrice(ticker: string, options: Parameters<typeof pricesModule.getCurrentPrice>[1] = {}) { return pricesModule.getCurrentPrice.call(this, ticker, options); }

    enqueueFinnhubRequest(symbol: string, options: Parameters<typeof pricesModule.enqueueFinnhubRequest>[1] = {}) { return pricesModule.enqueueFinnhubRequest.call(this, symbol, options); }

    async performFinnhubFetch(symbol: string, signal?: AbortSignal) { return pricesModule.performFinnhubFetch.call(this, symbol, signal); }

    getRequestScheduler() { return finnhubRequestsModule.getRequestScheduler.call(this); }

    isQuoteScopeVisible(scope: string) { return finnhubRequestsModule.isQuoteScopeVisible.call(this, scope); }

    syncQuoteScopesToActiveView() { return priceRefreshModule.syncQuoteScopesToActiveView.call(this); }

    initMarketStatus() { return marketStatusModule.initMarketStatus.call(this); }

    async fetchMarketStatus() { return marketStatusModule.fetchMarketStatus.call(this); }

    async fetchEarningsCalendar(tickers: string[], toDate: string) { return companyDataModule.fetchEarningsCalendar.call(this, tickers, toDate); }
    async fetchStockMetrics(ticker: string) { return companyDataModule.fetchStockMetrics.call(this, ticker); }
    async fetchSignalsData(ticker: string) { return companyDataModule.fetchSignalsData.call(this, ticker); }
    async fetchDividendCalendar(from: string, to: string) { return companyDataModule.fetchDividendCalendar.call(this, from, to); }
    async fetchCompanyProfile(ticker: string) { return companyDataModule.fetchCompanyProfile.call(this, ticker); }
    async fetchEarningsDate(ticker: string, toDate: string) { return companyDataModule.fetchEarningsDate.call(this, ticker, toDate); }
    async fetchEarningsSurprise(ticker: string) { return companyDataModule.fetchEarningsSurprise.call(this, ticker); }
    getEarningsDateForTrade(trade: Record<string, unknown>) { return companyDataModule.getEarningsDateForTrade.call(this, trade); }

    applyPositionHighlight(row: Parameters<typeof highlightsModule.applyPositionHighlight>[0], trade: Parameters<typeof highlightsModule.applyPositionHighlight>[1], currentPrice: number | null = null) { return highlightsModule.applyPositionHighlight.call(this, row, trade, currentPrice); }

    updateExpirationHighlight(cell: Parameters<typeof highlightsModule.updateExpirationHighlight>[0], trade: Parameters<typeof highlightsModule.updateExpirationHighlight>[1]) { return highlightsModule.updateExpirationHighlight.call(this, cell, trade); }

    updateItmHighlight(row: Parameters<typeof highlightsModule.updateItmHighlight>[0], trade: Parameters<typeof highlightsModule.updateItmHighlight>[1], currentPrice: number | null) { return highlightsModule.updateItmHighlight.call(this, row, trade, currentPrice); }

    resolveStrikeForHighlight(trade: Parameters<typeof highlightsModule.resolveStrikeForHighlight>[0], row: Parameters<typeof highlightsModule.resolveStrikeForHighlight>[1]) { return highlightsModule.resolveStrikeForHighlight.call(this, trade, row); }

    isInTheMoney(trade: Parameters<typeof highlightsModule.isInTheMoney>[0], currentPrice: number | null, row: Parameters<typeof highlightsModule.isInTheMoney>[2]) { return highlightsModule.isInTheMoney.call(this, trade, currentPrice, row); }

    inferOptionFlavor(trade: Parameters<typeof dashboardChartsModule.inferOptionFlavor>[0] = {}) { return dashboardChartsModule.inferOptionFlavor.call(this, trade); }

    renderHeadlineStrip(stats: Parameters<typeof headlineStripModule.renderHeadlineStrip>[0]) { return headlineStripModule.renderHeadlineStrip.call(this, stats); }
    renderInventoryStrip(stats: Parameters<typeof headlineStripModule.renderInventoryStrip>[0]) { return headlineStripModule.renderInventoryStrip.call(this, stats); }
    renderGroupedMetrics(stats: Parameters<typeof groupedMetricsModule.renderGroupedMetrics>[0]) { return groupedMetricsModule.renderGroupedMetrics.call(this, stats); }

    renderConcentration(stats: Parameters<typeof concentrationModule.renderConcentration>[0]) { return concentrationModule.renderConcentration.call(this, stats); }

    updatePerformanceTrendChart() { return performanceTrendModule.updatePerformanceTrendChart.call(this); }

    getWeekEndingFriday(dateInput: string | Date) { return dates.getWeekEndingFriday(dateInput); }

    getWeekKey(dateInput: string | Date) { return dates.getWeekKey(dateInput); }

    formatDayLabel(dateInput: string | Date) { return dates.formatDayLabel(dateInput); }

    formatWeekLabel(dateInput: string | Date) { return dates.formatWeekLabel(dateInput); }

    updateStrategyPerformanceChart() { return dashboardChartsModule.updateStrategyPerformanceChart.call(this); }

    updateWinRateByStrategyChart() { return dashboardChartsModule.updateWinRateByStrategyChart.call(this); }

    updateTradesList() { return tradesTableModule.updateTradesList.call(this); }

    getSelectedFilterValues(selectElement: Parameters<typeof filtersModule.getSelectedFilterValues>[0]) { return filtersModule.getSelectedFilterValues.call(this, selectElement); }

    normalizeFilterSelect(selectElement: Parameters<typeof filtersModule.normalizeFilterSelect>[0]) { return filtersModule.normalizeFilterSelect.call(this, selectElement); }

    resetFilterSelect(selectElement: Parameters<typeof filtersModule.resetFilterSelect>[0]) { return filtersModule.resetFilterSelect.call(this, selectElement); }

    restoreMultiSelectSelection(selectElement: Parameters<typeof filtersModule.restoreMultiSelectSelection>[0], previousValues: string[] = []) { return filtersModule.restoreMultiSelectSelection.call(this, selectElement, previousValues); }

    getSortableValue(trade: Parameters<typeof filtersModule.getSortableValue>[0], sortKey: string) { return filtersModule.getSortableValue.call(this, trade, sortKey); }

    compareSortableValues(a: unknown, b: unknown) { return filtersModule.compareSortableValues.call(this, a, b); }

    applySortToTrades(trades: Parameters<typeof filtersModule.applySortToTrades>[0], sortKey: string, direction = 'asc') { return filtersModule.applySortToTrades.call(this, trades, sortKey, direction); }

    populateFilters() { return filtersModule.populateFilters.call(this); }

    renderFilterChips() { return filterChipsModule.renderFilterChips.call(this); }

    setupKeyboardShortcuts() { return shortcutsModule.setupKeyboardShortcuts.call(this); }

    setupCommandPalette() { return commandPaletteModule.setupCommandPalette.call(this); }

    toggleCommandPalette(force?: boolean) { return commandPaletteModule.toggleCommandPalette.call(this, force); }

    filterTrades() { return filtersModule.filterTrades.call(this); }

    openTradesFilteredByTicker(ticker: unknown) { return filtersModule.openTradesFilteredByTicker.call(this, ticker); }
    openTradesFilteredByStrategy(strategy: unknown) { return filtersModule.openTradesFilteredByStrategy.call(this, strategy); }

    // UPDATED: table now includes selection column for merge workflow
    renderTradesTable(trades: Record<string, unknown>[] = this.trades) { return tradesTableModule.renderTradesTable.call(this, trades); }

    updateTradesGridMergeColumnVisibility() { return tradesTableModule.updateTradesGridMergeColumnVisibility.call(this); }

    refreshTradesGridSelectionState() { return tradesTableModule.refreshTradesGridSelectionState.call(this); }

    sortTrades(sortBy: string) { return tradesTableModule.sortTrades.call(this, sortBy); }

    deleteTrade(id: unknown, trade?: Parameters<typeof tradesTableModule.deleteTrade>[1]) { return tradesTableModule.deleteTrade.call(this, id, trade); }

    editTrade(id: unknown, trade?: Parameters<typeof tradesTableModule.editTrade>[1]) { return tradesTableModule.editTrade.call(this, id, trade); }

    exportToCSV() { return persistModule.exportToCSV.call(this); }

    // File System Access API Methods
    async saveDatabase() { return persistModule.saveDatabase.call(this); }

    getStorageTrades() { return persistModule.getStorageTrades.call(this); }

    buildTradeStorageSnapshot(trade: Parameters<typeof persistModule.buildTradeStorageSnapshot>[0]) { return persistModule.buildTradeStorageSnapshot.call(this, trade); }

    buildLegStorageSnapshot(leg: Parameters<typeof persistModule.buildLegStorageSnapshot>[0]) { return persistModule.buildLegStorageSnapshot.call(this, leg); }

    buildDatabasePayload() { return persistModule.buildDatabasePayload.call(this); }

    buildMCPContext() { return mcpModule.buildMCPContext.call(this); }

    buildMCPTrade(trade: Parameters<typeof mcpModule.buildMCPTrade>[0], options: Parameters<typeof mcpModule.buildMCPTrade>[1] = {}) { return mcpModule.buildMCPTrade(trade, options); }

    buildMCPAssignment(a: Parameters<typeof mcpModule.buildMCPAssignment>[0]) { return mcpModule.buildMCPAssignment(a); }

    async saveWithFileSystemAPI(data: unknown) { return persistModule.saveWithFileSystemAPI.call(this, data); }

    saveWithDownload(data: unknown) { return persistModule.saveWithDownload.call(this, data); }

    async loadDatabase() { return persistModule.loadDatabase.call(this); }

    async loadWithFileSystemAPI() { return persistModule.loadWithFileSystemAPI.call(this); }

    loadWithFileInput() { return persistModule.loadWithFileInput.call(this); }

    setupImportControls() { return importControlsModule.setupImportControls.call(this); }

    setupTradesMergeControls() { return importControlsModule.setupTradesMergeControls.call(this); }

    toggleTradesMergePanel(forceOpen: boolean | null = null) { return importControlsModule.toggleTradesMergePanel.call(this, forceOpen); }

    updateTradesMergeToggleLabel() { return importControlsModule.updateTradesMergeToggleLabel.call(this); }

    updateMergeColumnVisibility() { return importControlsModule.updateMergeColumnVisibility.call(this); }

    refreshTradesMergePanelContents() { return importControlsModule.refreshTradesMergePanelContents.call(this); }

    appendImportLog(entry: Partial<ImportLogEntry> = {}) { return importLogModule.appendImportLog.call(this, entry); }

    renderImportLog() { return importLogModule.renderImportLog.call(this); }

    updateImportSummary(details: ImportSummaryDetails = {}) { return importControlsModule.updateImportSummary.call(this, details); }

    renderImportSummary() { return importLogModule.renderImportSummary.call(this); }

    countImportReviewTrades(batchId: string | null = null) { return importControlsModule.countImportReviewTrades.call(this, batchId); }

    getImportReviewTrades() { return importControlsModule.getImportReviewTrades.call(this); }
    approveImportReviewTrade(id: string) { return importControlsModule.approveImportReviewTrade.call(this, id); }
    discardImportReviewTrade(id: string) { return importControlsModule.discardImportReviewTrade.call(this, id); }
    approveSelectedImportTrades() { return importControlsModule.approveSelectedImportTrades.call(this); }
    discardSelectedImportTrades() { return importControlsModule.discardSelectedImportTrades.call(this); }

    /**
     * Count ticker groups where multiple trades share the same ticker and
     * could potentially be merged (e.g. separate legs for a wheel strategy).
     */
    countMergeableTickerGroups() { return importMergeModule.countMergeableTickerGroups.call(this); }

    refreshImportMergeList() { return importMergeModule.refreshImportMergeList.call(this); }

    updateImportMergeButtonState() { return importMergeModule.updateImportMergeButtonState.call(this); }

    resolveMergedExitReason(trades: Parameters<typeof importMergeModule.resolveMergedExitReason>[0] = []) { return importMergeModule.resolveMergedExitReason.call(this, trades); }

    buildMergedTradeNote(trades: Parameters<typeof importMergeModule.buildMergedTradeNote>[0] = [], prefix = '') { return importMergeModule.buildMergedTradeNote.call(this, trades, prefix); }

    createMergedTradeFromTrades(trades: Parameters<typeof importMergeModule.createMergedTradeFromTrades>[0] = [], options: Parameters<typeof importMergeModule.createMergedTradeFromTrades>[1] = {}) { return importMergeModule.createMergedTradeFromTrades.call(this, trades, options); }

    mergeSelectedImportTrades() { return importMergeModule.mergeSelectedImportTrades.call(this); }

    mergeSelectedTradesFromList() { return importMergeModule.mergeSelectedTradesFromList.call(this); }

    renderTradeMergeSelectionSummary() { return importMergeModule.renderTradeMergeSelectionSummary.call(this); }

    renderTradeMergeGroups(trades = this.currentFilteredTrades) { return importMergeModule.renderTradeMergeGroups.call(this, trades); }

    updateTradesMergeButtonState() { return importMergeModule.updateTradesMergeButtonState.call(this); }

    syncTradeSelectionCheckboxes() { return importControlsModule.syncTradeSelectionCheckboxes.call(this); }

    syncSelectAllCheckbox() { return importControlsModule.syncSelectAllCheckbox.call(this); }

    handleSelectAllTrades(checked: boolean) { return importControlsModule.handleSelectAllTrades.call(this, checked); }

    pruneTradeMergeSelection() { return importMergeModule.pruneTradeMergeSelection.call(this); }

    async handleOfxFileSelection(event: Event) { return importControlsModule.handleOfxFileSelection.call(this, event); }

    async importOfxFile(file: Parameters<typeof importControlsModule.importOfxFile>[0], context: ImportContext = {}) { return importControlsModule.importOfxFile.call(this, file, context); }

    async importOfxContent(raw: string, context: ImportContext = {}) { return importControlsModule.importOfxContent.call(this, raw, context); }

    handleRobinhoodCsvFileSelection(event: Event) { return importRobinhoodModule.handleRobinhoodCsvFileSelection.call(this, event); }

    async importRobinhoodCsvFile(file: Parameters<typeof importControlsModule.importRobinhoodCsvFile>[0], context: ImportContext = {}) { return importControlsModule.importRobinhoodCsvFile.call(this, file, context); }

    async importRobinhoodCsvContent(raw: string, context: ImportContext = {}) { return importControlsModule.importRobinhoodCsvContent.call(this, raw, context); }

    parseRobinhoodCsv(raw: string) { return importRobinhoodModule.parseRobinhoodCsv.call(this, raw); }

    // --- Schwab CSV + generic CSV mapper (S3) ---

    detectCsvFormat(raw: string) { return importSchwabModule.detectCsvFormat.call(this, raw); }
    handleSchwabCsvFileSelection(event: Event) { return importSchwabModule.handleSchwabCsvFileSelection.call(this, event); }
    async importSchwabCsvFile(file: Parameters<typeof importSchwabModule.importSchwabCsvFile>[0], context: ImportContext = {}) { return importSchwabModule.importSchwabCsvFile.call(this, file, context); }
    async importSchwabCsvContent(raw: string, context: ImportContext = {}) { return importSchwabModule.importSchwabCsvContent.call(this, raw, context); }
    parseSchwabCsv(raw: string) { return importSchwabModule.parseSchwabCsv.call(this, raw); }
    parseSchwabTransaction(row: Parameters<typeof importSchwabModule.parseSchwabTransaction>[0]) { return importSchwabModule.parseSchwabTransaction.call(this, row); }
    mapSchwabAction(action: unknown) { return importSchwabModule.mapSchwabAction.call(this, action); }
    openCsvColumnMapper(raw: string, context: ImportContext = {}) { return csvMapperModule.openCsvColumnMapper.call(this, raw, context); }
    async importMappedCsvTransactions(transactions: Parameters<typeof csvMapperModule.importMappedCsvTransactions>[0], context: ImportContext = {}) { return csvMapperModule.importMappedCsvTransactions.call(this, transactions, context); }

    parseCsvRow(line: string) { return parseCsvRow(line); }

    parseRobinhoodTransaction(row: Parameters<typeof importRobinhoodModule.parseRobinhoodTransaction>[0]) { return importRobinhoodModule.parseRobinhoodTransaction.call(this, row); }

    parseRobinhoodOptionTransaction(data: Parameters<typeof importRobinhoodModule.parseRobinhoodOptionTransaction>[0]) { return importRobinhoodModule.parseRobinhoodOptionTransaction.call(this, data); }

    parseRobinhoodStockTransaction(data: Parameters<typeof importRobinhoodModule.parseRobinhoodStockTransaction>[0]) { return importRobinhoodModule.parseRobinhoodStockTransaction.call(this, data); }

    parseRobinhoodAssignedStockTransaction(row: Parameters<typeof importRobinhoodModule.parseRobinhoodAssignedStockTransaction>[0]) { return importRobinhoodModule.parseRobinhoodAssignedStockTransaction.call(this, row); }

    /**
     * Parse an OASGN row from a Robinhood CSV into an implicit closing leg.
     * A put assignment creates a BTC (Buy to Close) leg; a call assignment
     * creates an STC (Sell to Close) leg.  Premium is 0 because the exchange
     * closes the option via assignment, not a market transaction.
     */
    parseRobinhoodAssignmentClosingLeg(row: Parameters<typeof importRobinhoodModule.parseRobinhoodAssignmentClosingLeg>[0]) { return importRobinhoodModule.parseRobinhoodAssignmentClosingLeg.call(this, row); }

    mapRobinhoodTransCode(transCode: unknown) { return importRobinhoodModule.mapRobinhoodTransCode.call(this, transCode); }

    parseRobinhoodDate(value: string) { return importRobinhoodModule.parseRobinhoodDate.call(this, value); }

    normalizeRobinhoodDate(value: unknown) { return importRobinhoodModule.normalizeRobinhoodDate.call(this, value); }

    parseRobinhoodNumber(value: unknown) { return importRobinhoodModule.parseRobinhoodNumber.call(this, value); }

    calculateRobinhoodFees(quantity: number, premium: number, total: number) { return importRobinhoodModule.calculateRobinhoodFees.call(this, quantity, premium, total); }

    buildRobinhoodImportPayload(parsed: { transactions: ImportTransaction[] }, context: ImportContext = {}) { return csvOrdersModule.buildRobinhoodImportPayload.call(this, parsed, context); }

    /**
     * Consolidate multiple legs from split orders into aggregated legs.
     * When Robinhood splits an order into multiple fills, this combines them.
     */
    consolidateImportLegs(legs: Parameters<typeof importPositionKeysModule.consolidateImportLegs>[0] = []) { return importPositionKeysModule.consolidateImportLegs.call(this, legs); }

    buildLegFromRobinhoodTransaction(transaction: Parameters<typeof csvOrdersModule.buildLegFromRobinhoodTransaction>[0]) { return csvOrdersModule.buildLegFromRobinhoodTransaction.call(this, transaction); }

    applyRobinhoodImportResult(importResult: Parameters<typeof csvOrdersModule.applyRobinhoodImportResult>[0], context: ImportContext = {}) { return csvOrdersModule.applyRobinhoodImportResult.call(this, importResult, context); }

    parseOfx(raw: string) { return importOfxModule.parseOfx.call(this, raw); }

    extractOfxSecurities(doc: Parameters<typeof importOfxModule.extractOfxSecurities>[0]) { return importOfxModule.extractOfxSecurities.call(this, doc); }

    parseOptionContractSymbol(symbol = '') { return importPositionKeysModule.parseOptionContractSymbol.call(this, symbol); }

    parseOfxDate(value: unknown) { return importOfxModule.parseOfxDate.call(this, value); }

    mapOfxOrderType(tag: string, rawType: unknown) { return importOfxModule.mapOfxOrderType(tag, rawType); }

    extractOfxTransactions(doc: Parameters<typeof importOfxModule.extractOfxTransactions>[0], securities: Parameters<typeof importOfxModule.extractOfxTransactions>[1]) { return importOfxModule.extractOfxTransactions.call(this, doc, securities); }

    sanitizeExternalLegId(value: unknown) { return importPositionKeysModule.sanitizeExternalLegId.call(this, value); }

    groupTransactionsForImport(transactions: Parameters<typeof importPositionKeysModule.groupTransactionsForImport>[0] = []) { return importPositionKeysModule.groupTransactionsForImport.call(this, transactions); }

    buildLegFromTransaction(transaction: Parameters<typeof importPositionKeysModule.buildLegFromTransaction>[0]) { return importPositionKeysModule.buildLegFromTransaction.call(this, transaction); }

    sanitizeImportedLeg(leg: Parameters<typeof importPositionKeysModule.sanitizeImportedLeg>[0]) { return importPositionKeysModule.sanitizeImportedLeg.call(this, leg); }

    buildPositionKey(ticker: unknown, leg: Parameters<typeof importPositionKeysModule.buildPositionKey>[1], options: Parameters<typeof importPositionKeysModule.buildPositionKey>[2] = {}) { return importPositionKeysModule.buildPositionKey.call(this, ticker, leg, options); }

    buildPositionIndex(trades: Parameters<typeof importPositionKeysModule.buildPositionIndex>[0] = []) { return importPositionKeysModule.buildPositionIndex.call(this, trades); }

    consumePositionMatches(index: Parameters<typeof importPositionKeysModule.consumePositionMatches>[0], key: string, leg: Parameters<typeof importPositionKeysModule.consumePositionMatches>[2]) { return importPositionKeysModule.consumePositionMatches.call(this, index, key, leg); }

    buildExistingExternalIdSet() { return importPositionKeysModule.buildExistingExternalIdSet.call(this); }

    inferStrategyFromLegs(legs: Parameters<typeof importPositionKeysModule.inferStrategyFromLegs>[0] = []) { return importPositionKeysModule.inferStrategyFromLegs.call(this, legs); }

    composeImportNotes(context: Parameters<typeof importPositionKeysModule.composeImportNotes>[0] = {}, options: Parameters<typeof importPositionKeysModule.composeImportNotes>[1] = {}) { return importPositionKeysModule.composeImportNotes.call(this, context, options); }

    buildOfxImportPayload(parsed: Parameters<typeof ofxOrdersModule.buildOfxImportPayload>[0], context: ImportContext = {}) { return ofxOrdersModule.buildOfxImportPayload.call(this, parsed, context); }

    applyOfxImportResult(importResult: Parameters<typeof ofxOrdersModule.applyOfxImportResult>[0], context: ImportContext = {}) { return ofxOrdersModule.applyOfxImportResult.call(this, importResult, context); }

    processLoadedData(data: Record<string, unknown>, metadata: Record<string, unknown> = {}) { return persistModule.processLoadedData.call(this, data, metadata); }

    newDatabase() { return persistModule.newDatabase.call(this); }

    updateFileNameDisplay() { return notificationsModule.updateFileNameDisplay.call(this); }

    updateUnsavedIndicator() { return notificationsModule.updateUnsavedIndicator.call(this); }

    showLoadingIndicator(text = 'Loading...') { return notificationsModule.showLoadingIndicator.call(this, text); }

    hideLoadingIndicator() { return notificationsModule.hideLoadingIndicator.call(this); }

    showNotification(message: string, type: ToastVariant = 'info') { return notificationsModule.showNotification.call(this, message, type); }

    markUnsavedChanges() { return notificationsModule.markUnsavedChanges.call(this); }

    saveToStorage(metadata: Record<string, unknown> = {}) { return persistModule.saveToStorage.call(this, metadata); }

    async loadFromStorage() { return persistModule.loadFromStorage.call(this); }

    formatNumber(value: unknown, options: Parameters<typeof fmt.formatNumber>[1] = {}) { return fmt.formatNumber(value, options); }

    formatPercent(value: unknown, fallback = '—', options: Parameters<typeof fmt.formatPercent>[2] = {}) { return fmt.formatPercent(value, fallback, options); }

    getStrategyDisplayName(strategy = '') { return fmt.getStrategyDisplayName(strategy); }

    escapeHTML(value: unknown) { return dom.escapeHTML(value); }

    formatCurrency(amount: unknown, options: Parameters<typeof fmt.formatCurrency>[1] = {}) { return fmt.formatCurrency(amount, options); }

    formatDate(dateString: string | null | undefined) { return dates.formatDate(dateString); }
}

// AI agent classes have moved to src/ai/{local,gemini}-agent.js.

// Initialize the application when DOM is ready
document.addEventListener('DOMContentLoaded', function () {
    window.tracker = new GammaLedger();
});

// Global error handlers for improved stability
window.addEventListener('error', (event) => {
    // event.error is null for resource-load failures (img/script 404s, CORS blocks)
    // — those are non-fatal; suppress them to avoid console noise.
    if (event.error !== null && event.error !== undefined) {
        console.error('Global error caught:', event.error);
    }
    // Prevent the error from breaking the app completely
    event.preventDefault();
});

window.addEventListener('unhandledrejection', (event) => {
    console.error('Unhandled promise rejection:', event.reason);
    // Prevent unhandled promise rejections from crashing the app
    event.preventDefault();
});

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
    if (window.tracker && typeof window.tracker.cleanup === 'function') {
        window.tracker.cleanup();
    }
});
