// After a CSV import the import page must show that import, as it does after an OFX import.
import { describe, expect, it, vi } from 'vitest'
import { countImportReviewTrades, updateImportSummary } from '../../src/imports/controls'
import { createContext } from './helpers/context'

// Buying back an option that was never sold in this file: it has no opening trade, so it needs a review.
const FILE = `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"11/02/2026","Buy to Close","XYZ 11/20/2026 50.00 P","PUT","1","$0.50","","-$50.00"
"11/02/2026","Buy","ABC","ABC INC","100","$100.00","","-$10000.00"`

function importFile(file: string, batchId: string) {
    const context = createContext()
    const calls: string[] = []
    Object.assign(context, {
        importSummary: null, importMergeSelection: new Set(['old']),
        updateImportSummary: (details: never) => updateImportSummary.call(context as never, details),
        renderImportSummary: () => calls.push(`summary ${context.importSummary?.batchId}`),
        refreshImportMergeList: () => calls.push('review list'),
        saveToStorage: vi.fn(), markUnsavedChanges: vi.fn(), updateDashboard: vi.fn(), showNotification: vi.fn(), appendImportLog: vi.fn()
    })
    const source = { fileName: 'file.csv', batchId, sourceLabel: 'Schwab' }
    context.applyRobinhoodImportResult(context.buildRobinhoodImportPayload(context.parseSchwabCsv(file), source), source)
    return { context, calls }
}

describe('import page after a CSV import', () => {
    it('shows the counts of this import and refreshes the review list', () => {
        const { context, calls } = importFile(FILE, 'SCHWAB-1')
        expect(context.importSummary).toMatchObject({
            fileName: 'file.csv', batchId: 'SCHWAB-1', mergedTrades: 0,
            stats: { totalTransactions: 2, totalTradesCreated: 2, reviewTradesCreated: 1, tradesUpdated: 0 }
        })
        expect(context.importSummary.reviewTradeIds).toHaveLength(1)
        expect(calls).toEqual(['summary SCHWAB-1', 'review list'])
    })

    it('counts a trade held for review because of its many legs as part of this import', () => {
        const buys = [1, 2, 3, 4, 5].map(day => `"11/0${day}/2026","Buy","ABC","ABC INC","10","$100.00","","-$1000.00"`)
        const { context } = importFile([FILE.split('\n')[0], ...buys].join('\n'), 'SCHWAB-2')
        expect(context.trades).toHaveLength(1)
        expect(countImportReviewTrades.call(context as never, 'SCHWAB-2')).toBe(1)
    })
})
