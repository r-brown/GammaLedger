// Watch price and notes are edited in the watchlist table itself.
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { AllCommunityModule } from 'ag-grid-community'
import { GRID_MODULES } from '../../src/ui/tables/ag-grid'
import { buildGridOptions } from '../../src/ui/watchlist-table'

interface GridModule {
    moduleName: string
    apiFunctions?: Record<string, unknown>
    dependsOn?: GridModule[]
}

function withDependencies(modules: GridModule[]): GridModule[] {
    return modules.flatMap(module => [module, ...withDependencies(module.dependsOn ?? [])])
}
const functionsOf = (modules: GridModule[]) =>
    new Set(modules.flatMap(module => Object.keys(module.apiFunctions ?? {})))

const loaded = withDependencies(GRID_MODULES as unknown as GridModule[])
const all = withDependencies([AllCommunityModule as unknown as GridModule])

const src = new URL('../../src/', import.meta.url)
const code = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.ts'))
    .map(name => readFileSync(new URL(name, src), 'utf8'))
    .join('\n')

function editing() {
    const entry = { ticker: 'AAPL', rating: null, notes: '', addedDate: '2026-12-01', targetPrice: 150 as number | null }
    const context = {
        watchlist: [entry],
        watchlistGridApi: null,
        expandedWatchlistTicker: null,
        markUnsavedChanges: vi.fn(),
        saveToStorage: vi.fn()
    }
    const columns = buildGridOptions.call(context as never).columnDefs as {
        colId: string
        cellEditor?: string
        valueSetter?: (params: unknown) => boolean
    }[]
    const edit = (colId: string, oldValue: unknown, newValue: unknown) =>
        columns.find(column => column.colId === colId)!.valueSetter!({ data: { ...entry }, oldValue, newValue })
    return { entry, context, columns, edit }
}

describe('table modules', () => {
    it('are loaded for every table function the app calls', () => {
        const available = functionsOf(loaded)
        const missing = [...functionsOf(all)]
            .filter(name => new RegExp(`api\\)?[?!]?\\.${name}\\(`, 'i').test(code) && !available.has(name))
        expect(missing).toEqual([])
    })

    it('include the editors for the editable columns', () => {
        const names = loaded.map(module => module.moduleName)
        expect(names).toContain('TextEditor')
        expect(names).toContain('NumberEditor')
    })
})

describe('editing the watchlist', () => {
    it('saves the watch price as a number and notes as text', () => {
        const { entry, context, columns, edit } = editing()
        expect(columns.find(column => column.colId === 'targetPrice')!.cellEditor).toBe('agNumberCellEditor')
        edit('targetPrice', 150, 1200.5)
        edit('notes', '', 'Wait for the dip')
        expect(entry).toMatchObject({ targetPrice: 1200.5, notes: 'Wait for the dip' })
        expect(context.saveToStorage).toHaveBeenCalledTimes(2)
    })

    it('clears the watch price when it is emptied or zero', () => {
        for (const value of [null, 0]) {
            const { entry, edit } = editing()
            edit('targetPrice', 150, value)
            expect(entry.targetPrice).toBeNull()
        }
    })
})
