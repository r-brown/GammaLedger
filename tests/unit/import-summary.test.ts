import { describe, expect, it } from 'vitest'
import { updateImportSummary } from '../../src/imports/controls'
import type { ImportSummary } from '../../src/types/imports'

type Context = ThisParameterType<typeof updateImportSummary>

function summaryOf(details: Parameters<typeof updateImportSummary>[0]): ImportSummary | null {
    const context = { importSummary: null, importMergeSelection: new Set(['t1']) } as unknown as Context
    updateImportSummary.call(context, details)
    expect(context.importMergeSelection.size).toBe(0)
    return context.importSummary
}

describe('import summary', () => {
    it('has no review trades and no merges when an import created nothing', () => {
        const timestamp = new Date('2026-12-22T10:00:00Z')
        expect(summaryOf({ fileName: 'empty.ofx', timestamp, stats: { totalTransactions: 0 } })).toEqual({
            timestamp, fileName: 'empty.ofx', batchId: null, stats: { totalTransactions: 0 }, reviewTradeIds: [], mergedTrades: 0
        })
    })

    it('falls back to a general name and the current time', () => {
        const before = Date.now()
        const summary = summaryOf({})
        expect(summary?.fileName).toBe('Broker import')
        expect(summary?.timestamp.getTime()).toBeGreaterThanOrEqual(before)
    })
})
