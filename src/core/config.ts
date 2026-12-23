// Application constants - frozen for immutability

declare const __APP_VERSION__: string
export const APP_VERSION: string = __APP_VERSION__

// ---------------------------------------------------------------------------
// Gemini models — single source of truth for IDs, labels, and derived type
// ---------------------------------------------------------------------------

export const GEMINI_MODELS = [
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
    { id: 'gemini-3.5-flash',      label: 'Gemini 3.5 Flash' },
    { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (Preview)' },
] as const

export type GeminiModel = typeof GEMINI_MODELS[number]['id']

// ---------------------------------------------------------------------------
// AI providers
// ---------------------------------------------------------------------------

export const AI_PROVIDER_IDS = ['gemini', 'openrouter'] as const
export type AIProviderId = typeof AI_PROVIDER_IDS[number]

/** Whole-request budget for one LLM call, including reading a streamed body. */
export const LLM_REQUEST_TIMEOUT_MS = 120_000

export const DEFAULT_OPENROUTER_MODEL = 'google/gemini-3.8-flash'
export const OPENROUTER_CHAT_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'
export const OPENROUTER_MODELS_ENDPOINT = 'https://openrouter.ai/api/v1/models'
/** Sent as HTTP-Referer / X-Title so OpenRouter attributes traffic to the app. */
const OPENROUTER_APP_URL = 'https://gammaledger.com'
const OPENROUTER_APP_TITLE = 'GammaLedger'
/** Marketplace categories (lowercase, hyphenated, max two per request). */
const OPENROUTER_APP_CATEGORIES = 'personal-agent'
/** OpenRouter app-attribution headers (X-Title kept for backwards compatibility). */
export const OPENROUTER_ATTRIBUTION_HEADERS: Readonly<Record<string, string>> = {
    'HTTP-Referer': OPENROUTER_APP_URL,
    'X-OpenRouter-Title': OPENROUTER_APP_TITLE,
    'X-Title': OPENROUTER_APP_TITLE,
    'X-OpenRouter-Categories': OPENROUTER_APP_CATEGORIES
}
export const OPENROUTER_MAX_FALLBACK_MODELS = 2

// JEV (TypeSafe AI) typed decisions (AI verdict, thesis drift), served by OpenRouter's
// Decisions API with the user's OpenRouter key — no separate key.
export const OPENROUTER_DECISIONS_ENDPOINT = 'https://openrouter.ai/api/alpha/decisions'
/**
 * Default JEV release. Users can pick another in Settings → AI (stored as `jevModel`, absent while
 * default), so bumping this moves everyone who never changed it. Keep the answer schema strict.
 */
export const JEV_DEFAULT_MODEL = 'typesafe/jev-1.14'
/** Releases offered as suggestions in the settings field; any other `provider/model` ID is still accepted. */
export const JEV_KNOWN_MODELS: readonly string[] = [JEV_DEFAULT_MODEL, 'typesafe/jev-1.13']
/** JEV answers in well under a second; a short budget keeps a stuck call from holding a panel. */
export const JEV_REQUEST_TIMEOUT_MS = 15_000
export const JEV_INPUT_USD_PER_MILLION = 0.042

// ---------------------------------------------------------------------------
// Config shape type
// ---------------------------------------------------------------------------

interface AppConfigShape {
    GEMINI: {
        readonly DEFAULT_MODEL: GeminiModel
        readonly ALLOWED_MODELS: readonly string[]
        readonly DEFAULT_TEMPERATURE: number
        readonly DEFAULT_ENDPOINT: string
    }
    STORAGE: {
        readonly GEMINI_CONFIG: string
        readonly GEMINI_SECRET: string
        readonly DISCLAIMER: string
        readonly AI_COACH_CONSENT: string
        readonly SIDEBAR_COLLAPSED: string
        readonly THEME: string
        readonly LOCAL_DATABASE: string
        readonly LOCAL_DATABASE_RECOVERY: string
        readonly UNSAVED_CHANGES: string
        readonly DEFAULT_FEE_PER_CONTRACT: string
        readonly FINNHUB_RATE_LIMIT: string
        readonly FINNHUB_CONFIG: string
        readonly FINNHUB_SECRET: string
        readonly GEMINI_MAX_TOKENS: string
        readonly ANNOUNCEMENT_DISMISSED: string
        readonly LAST_STRATEGY: string
        readonly STARTUP_BEHAVIOR: string
        readonly EXTERNAL_ANALYTICS: string
        readonly SCHWAB_VAULT: string
        readonly SCHWAB_SETTINGS: string
        readonly SCHWAB_SESSION_KEY: string
        readonly SCHWAB_QUOTE_CACHE: string
        readonly AI_PROVIDER: string
        readonly OPENROUTER_CONFIG: string
        readonly OPENROUTER_SECRET: string
        readonly ACCOUNT_SIZE: string
        readonly MARKET_RESEARCH_CACHE: string
        readonly WATCHLIST_SCAN_HISTORY: string
        readonly LEGACY_KEYS: readonly string[]
    }
    SHARE_CARD: {
        readonly EXPORT_SIZE: number
        readonly CHART_WIDTH_RATIO: number
        readonly CHART_HEIGHT_RATIO: number
        readonly CHART_MIN_HEIGHT: number
    }
    PL_RANGES: readonly string[]
    RISK_RULES: {
        readonly MAX_COLLATERAL_PER_TRADE_USD: number
        readonly TARGET_SHARE_PCT: number
        readonly CRITICAL_SHARE_PCT: number
        readonly TARGET_POSITION_COUNT: number
    }
}

export const APP_CONFIG: AppConfigShape = Object.freeze({
    GEMINI: {
        DEFAULT_MODEL: GEMINI_MODELS[1].id,
        ALLOWED_MODELS: Object.freeze(GEMINI_MODELS.map(m => m.id)),
        DEFAULT_TEMPERATURE: 0.25,
        DEFAULT_ENDPOINT: 'https://generativelanguage.googleapis.com/v1beta/models'
    },
    STORAGE: {
        GEMINI_CONFIG: 'GammaLedgerGeminiConfig',
        GEMINI_SECRET: 'GammaLedgerGeminiSecret',
        DISCLAIMER: 'GammaLedgerDisclaimerAcceptedAt',
        AI_COACH_CONSENT: 'GammaLedgerAICoachConsentAt',
        SIDEBAR_COLLAPSED: 'GammaLedgerSidebarCollapsed',
        THEME: 'GammaLedgerTheme',
        LOCAL_DATABASE: 'GammaLedgerLocalDatabase',
        /** Last cached database that failed to load, kept instead of being overwritten. */
        LOCAL_DATABASE_RECOVERY: 'GammaLedgerLocalDatabaseRecovery',
        /** Present while the journal has changes that are not in a file yet. */
        UNSAVED_CHANGES: 'GammaLedgerUnsavedChanges',
        DEFAULT_FEE_PER_CONTRACT: 'GammaLedgerDefaultFeePerContract',
        FINNHUB_RATE_LIMIT: 'GammaLedgerFinnhubRateLimit',
        FINNHUB_CONFIG: 'GammaLedgerFinnhubConfig',
        FINNHUB_SECRET: 'GammaLedgerFinnhubSecret',
        GEMINI_MAX_TOKENS: 'GammaLedgerGeminiMaxTokens',
        ANNOUNCEMENT_DISMISSED: 'GammaLedgerAnnouncementDismissedId',
        LAST_STRATEGY: 'GammaLedgerLastStrategy',
        STARTUP_BEHAVIOR: 'GammaLedgerStartupBehavior',
        EXTERNAL_ANALYTICS: 'GammaLedgerExternalAnalytics',
        SCHWAB_VAULT: 'GammaLedgerSchwabVault',
        SCHWAB_SETTINGS: 'GammaLedgerSchwabSettings',
        SCHWAB_SESSION_KEY: 'GammaLedgerSchwabSessionKey',
        SCHWAB_QUOTE_CACHE: 'GammaLedgerSchwabQuoteCache',
        AI_PROVIDER: 'GammaLedgerAIProvider',
        OPENROUTER_CONFIG: 'GammaLedgerOpenRouterConfig',
        OPENROUTER_SECRET: 'GammaLedgerOpenRouterSecret',
        ACCOUNT_SIZE: 'GammaLedgerAccountSize',
        /** Finnhub research (metrics, signals, earnings) per ticker with fetch times, so a reload doesn't refetch it. */
        MARKET_RESEARCH_CACHE: 'GammaLedgerMarketResearchCache',
        /** The last Watchlist scan's verdicts, so the next scan can say what changed. */
        WATCHLIST_SCAN_HISTORY: 'GammaLedgerWatchlistScanHistory',
        LEGACY_KEYS: Object.freeze([
            'GammaLedgerTrades',
            'GammaLedgerDatabase',
            'GammaLedgerLocalState',
            'GammaLedgerState'
        ])
    },
    SHARE_CARD: {
        EXPORT_SIZE: 1080,
        CHART_WIDTH_RATIO: 0.78,
        CHART_HEIGHT_RATIO: 0.42,
        CHART_MIN_HEIGHT: 320
    },
    PL_RANGES: Object.freeze(['7D', 'MTD', '1M', '3M', 'YTD', '1Y', 'ALL']),
    RISK_RULES: {
        MAX_COLLATERAL_PER_TRADE_USD: 1000,
        TARGET_SHARE_PCT: 5,
        CRITICAL_SHARE_PCT: 20,
        TARGET_POSITION_COUNT: 20
    }
});

// ---------------------------------------------------------------------------
// Legacy constants for backward compatibility with existing call sites
// ---------------------------------------------------------------------------

export const DEFAULT_GEMINI_MODEL: GeminiModel = APP_CONFIG.GEMINI.DEFAULT_MODEL;
export const GEMINI_ALLOWED_MODELS: readonly string[] = APP_CONFIG.GEMINI.ALLOWED_MODELS;
export const DEFAULT_GEMINI_TEMPERATURE: number = APP_CONFIG.GEMINI.DEFAULT_TEMPERATURE;
export const DEFAULT_GEMINI_ENDPOINT: string = APP_CONFIG.GEMINI.DEFAULT_ENDPOINT;
export const GEMINI_STORAGE_KEY: string = APP_CONFIG.STORAGE.GEMINI_CONFIG;
export const GEMINI_SECRET_STORAGE_KEY: string = APP_CONFIG.STORAGE.GEMINI_SECRET;
export const AI_PROVIDER_STORAGE_KEY: string = APP_CONFIG.STORAGE.AI_PROVIDER;
export const OPENROUTER_STORAGE_KEY: string = APP_CONFIG.STORAGE.OPENROUTER_CONFIG;
export const OPENROUTER_SECRET_STORAGE_KEY: string = APP_CONFIG.STORAGE.OPENROUTER_SECRET;
export const ACCOUNT_SIZE_STORAGE_KEY: string = APP_CONFIG.STORAGE.ACCOUNT_SIZE;
export const DISCLAIMER_STORAGE_KEY: string = APP_CONFIG.STORAGE.DISCLAIMER;
export const AI_COACH_CONSENT_STORAGE_KEY: string = APP_CONFIG.STORAGE.AI_COACH_CONSENT;
export const SIDEBAR_COLLAPSED_STORAGE_KEY: string = APP_CONFIG.STORAGE.SIDEBAR_COLLAPSED;
export const LOCAL_STORAGE_KEY: string = APP_CONFIG.STORAGE.LOCAL_DATABASE;
export const LEGACY_STORAGE_KEY: string = APP_CONFIG.STORAGE.LEGACY_KEYS[0];
export const LEGACY_STORAGE_KEYS: readonly string[] = APP_CONFIG.STORAGE.LEGACY_KEYS;
export const SHARE_CARD_EXPORT_SIZE: number = APP_CONFIG.SHARE_CARD.EXPORT_SIZE;
export const SHARE_CARD_CHART_WIDTH_RATIO: number = APP_CONFIG.SHARE_CARD.CHART_WIDTH_RATIO;
export const SHARE_CARD_CHART_HEIGHT_RATIO: number = APP_CONFIG.SHARE_CARD.CHART_HEIGHT_RATIO;
export const SHARE_CARD_CHART_MIN_HEIGHT: number = APP_CONFIG.SHARE_CARD.CHART_MIN_HEIGHT;
export const CUMULATIVE_PL_RANGES: readonly string[] = APP_CONFIG.PL_RANGES;
export const DEFAULT_FEE_STORAGE_KEY: string = APP_CONFIG.STORAGE.DEFAULT_FEE_PER_CONTRACT;
export const STARTUP_BEHAVIOR_STORAGE_KEY: string = APP_CONFIG.STORAGE.STARTUP_BEHAVIOR;
export const FINNHUB_RATE_LIMIT_STORAGE_KEY: string = APP_CONFIG.STORAGE.FINNHUB_RATE_LIMIT;
export const FINNHUB_STORAGE_KEY: string = APP_CONFIG.STORAGE.FINNHUB_CONFIG;
export const FINNHUB_SECRET_STORAGE_KEY: string = APP_CONFIG.STORAGE.FINNHUB_SECRET;
export const GEMINI_MAX_TOKENS_STORAGE_KEY: string = APP_CONFIG.STORAGE.GEMINI_MAX_TOKENS;
export const EXTERNAL_ANALYTICS_STORAGE_KEY: string = APP_CONFIG.STORAGE.EXTERNAL_ANALYTICS;
export const DEFAULT_EXTERNAL_ANALYTICS_URL = 'https://www.investing.com/search/?q={ticker}' as const;
export const DEFAULT_FINNHUB_RATE_LIMIT = 60 as const;
export const DEFAULT_GEMINI_MAX_TOKENS = 65536 as const;
/** Output-token cap shared by every AI provider (stored under the legacy Gemini key). */
export const DEFAULT_AI_MAX_TOKENS: number = DEFAULT_GEMINI_MAX_TOKENS;
export const CURRENT_STORAGE_VERSION = '2.6' as const;

// ---------------------------------------------------------------------------
// Runtime field sets — used to strip transient properties before persistence
// ---------------------------------------------------------------------------

export const RUNTIME_TRADE_FIELDS: ReadonlySet<string> = new Set([
    'legsCount',
    'openContracts',
    'closeContracts',
    'openLegs',
    'rollLegs',
    'totalFees',
    'totalDebit',
    'totalCredit',
    'cashFlow',
    'capitalAtRisk',
    'fees',
    'primaryLeg',
    'tradeType',
    'tradeDirection',
    'quantity',
    'strikePrice',
    'multiplier',
    'displayStrike',
    'activeStrikePrice',
    'entryPrice',
    'exitPrice',
    'pmccShortExpiration',
    'longExpirationDate',
    'entryDate',
    'exitDate',
    'pl',
    'roi',
    'maxRisk',
    'maxRiskLabel',
    'riskIsUnlimited',
    'lifecycleMeta',
    'lifecycleStatus',
    'partialClose',
    'rolledForward',
    'autoExpired',
    'daysHeld',
    'dte',
    'weeklyROI',
    'monthlyROI',
    'annualizedROI',
    'wheelCoverage',
    'shares',
    'effectiveCostBasis',
    'marketValue',
    'unrealizedPL',
    'marketPriceSource',
    'longCallCarryingValue',
    'unpricedShareLegs',
    'assumedShareLegs'
]);

export const RUNTIME_LEG_FIELDS: ReadonlySet<string> = new Set([
    'importBatchId',
    'tickerSymbol',
    'priceInferred',
    'priceAssumed'
]);
