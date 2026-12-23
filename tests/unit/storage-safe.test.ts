// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { safeLocalStorage, safeSessionStorage } from '../../src/core/storage'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear() })

const blocked = (name: string) => {
    const fail = () => { throw new DOMException('blocked', name) }
    return { getItem: fail, setItem: fail, removeItem: fail }
}

describe.each([['local', safeLocalStorage, 'localStorage'], ['session', safeSessionStorage, 'sessionStorage']] as const)('%s storage', (_, storage, global) => {
    it('saves, reads and removes', () => {
        expect(storage.setItem('a', '1')).toBe(true)
        expect(storage.getItem('a')).toBe('1')
        expect(storage.removeItem('a')).toBe(true)
        expect(storage.getItem('a')).toBeNull()
    })

    it('reports a failure instead of stopping the app when the browser blocks storage', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        for (const reason of ['SecurityError', 'UnknownError']) {
            vi.stubGlobal(global, blocked(reason))
            expect([storage.getItem('a'), storage.setItem('a', '1'), storage.removeItem('a')]).toEqual([null, false, false])
        }
    })
})

it('tells the user when the browser storage is full', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const alert = vi.fn()
    vi.stubGlobal('alert', alert)
    vi.stubGlobal('localStorage', blocked('QuotaExceededError'))
    expect(safeLocalStorage.setItem('a', '1')).toBe(false)
    expect(alert).toHaveBeenCalledOnce()
})
