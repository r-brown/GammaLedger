// The app as storage and imports see it: real calculations, real saving, and a page that only takes notes.
import { vi } from 'vitest'
import { createContext, type ContextOptions, type TestContext } from './context'

export const DATABASE = 'GammaLedgerLocalDatabase'
export const RECOVERY = 'GammaLedgerLocalDatabaseRecovery'

export function createApp(options: ContextOptions = {}): TestContext {
    const app = createContext(options)
    const notices: string[] = []
    return Object.assign(app, {
        /** Every message the user has seen, as "type: text". */
        notices,
        watchlist: [], currentView: 'dashboard', currentFilteredTrades: [],
        currentFileHandle: null, currentFileName: null, currentFileLastModified: null,
        hasUnsavedChanges: false, supportsFileSystemAccess: false,
        importLog: [], importSummary: null, importMergeSelection: new Set(), tradeMergeSelection: new Set(),
        importControlsInitialized: false, tradesMergeInitialized: false, tradesMergePanelOpen: false,
        showNotification: (text: string, type = 'info') => { notices.push(`${type}: ${text}`) },
        markUnsavedChanges: () => { app.hasUnsavedChanges = true },
        updateDashboard: vi.fn(), updateTradesList: vi.fn(), updateFileNameDisplay: vi.fn(), updateUnsavedIndicator: vi.fn(),
        initializeAIChat: vi.fn(), showLoadingIndicator: vi.fn(), hideLoadingIndicator: vi.fn(),
        filterTrades: vi.fn(), showView: vi.fn(), editTrade: vi.fn(),
        updateTradesGridMergeColumnVisibility: vi.fn(), refreshTradesGridSelectionState: vi.fn()
    })
}

/** A made-up cash-secured put: sold for 2.00, one contract, strike 50. */
export const soldPut = (id = 'T1', changes: Record<string, unknown> = {}) => ({
    id, ticker: 'XYZ', strategy: 'Cash-Secured Put',
    legs: [{ id: `${id}-L1`, orderType: 'STO', type: 'PUT', quantity: 1, multiplier: 100, strike: 50, premium: 2, fees: 1,
        executionDate: '2026-11-02', expirationDate: '2027-02-19' }],
    ...changes
})

/** The same put, bought back for 0.50: 200 - 50 - 2 fees = 148. */
export const closedPut = (id = 'T2', changes: Record<string, unknown> = {}) => {
    const trade = soldPut(id, changes)
    return { ...trade, legs: [...trade.legs, { ...trade.legs[0], id: `${id}-L2`, orderType: 'BTC', premium: 0.5, executionDate: '2026-11-10' }] }
}
