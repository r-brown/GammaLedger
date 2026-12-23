// @vitest-environment jsdom
// Finding the database file again after a reload, without overwriting a newer version of it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, soldPut } from './helpers/app'
import type { TestContext } from './helpers/context'

/** As much of IndexedDB as the app uses. Its contents outlive a "reload" (a new app). */
function fakeIndexedDB(kept = new Map<string, unknown>()) {
    const answer = (result?: unknown) => {
        const request: TestContext = { result }
        queueMicrotask(() => { request.onupgradeneeded?.(); request.onsuccess?.() })
        return request
    }
    const store = { put: (value: unknown, key: string) => answer(kept.set(key, value)), get: (key: string) => answer(kept.get(key)) }
    return { open: () => answer({ createObjectStore: () => {}, transaction: () => ({ objectStore: () => store }), close: () => {} }) }
}

function diskFile(name = 'mine.json') {
    const file = { name, text: '', lastModified: 1, permission: 'granted',
        requestPermission: async () => file.permission,
        getFile: async () => ({ lastModified: file.lastModified, text: async () => file.text }),
        createWritable: async () => ({ write: async (data: string) => { file.text = data }, close: async () => { file.lastModified += 1 } }) }
    return file
}

const picker = window as unknown as TestContext
let app: TestContext
const start = async () => {
    app = createApp()
    app.supportsFileSystemAccess = true
    await app.loadFromStorage()
}

beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('indexedDB', fakeIndexedDB())
    await start()
    app.stats([soldPut()])
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); delete picker.showSaveFilePicker; delete picker.showOpenFilePicker })

async function saveAndReload(file = diskFile()) {
    picker.showSaveFilePicker = vi.fn(async () => file)
    await app.saveDatabase()
    await start()
    return file
}

describe('after a reload', () => {
    it('saves to the same file without asking for it again', async () => {
        const file = await saveAndReload()
        app.trades[0].notes = 'later'
        await app.saveDatabase()
        expect(JSON.parse(file.text).trades[0].notes).toBe('later')
        expect(picker.showSaveFilePicker).toHaveBeenCalledOnce()
    })

    it('does not overwrite a file that another device has changed', async () => {
        const file = await saveAndReload()
        file.text = 'newer'; file.lastModified = 99
        await app.saveDatabase()
        expect(file.text).toBe('newer')
        expect(app.notices).toEqual([expect.stringMatching(/^error: "mine.json" has changed on disk/)])
    })

    it('remembers an opened file too', async () => {
        const file = diskFile('opened.json')
        file.text = JSON.stringify([soldPut('N')])
        picker.showOpenFilePicker = async () => [file]
        picker.showSaveFilePicker = async () => diskFile('wrong.json')
        await app.loadDatabase()
        await start()
        file.lastModified = 99
        await app.saveDatabase()
        expect(app.notices).toEqual([expect.stringMatching(/^error: "opened.json" has changed on disk/)])
    })

    it('writes nothing when the user does not allow it', async () => {
        const file = await saveAndReload()
        const before = file.text
        file.permission = 'denied'
        app.trades[0].notes = 'later'
        await app.saveDatabase()
        expect(file.text).toBe(before)
        expect(app.notices).toEqual([])
    })

    it('asks for a file when the remembered one is gone', async () => {
        const file = await saveAndReload()
        file.getFile = async () => { throw new DOMException('gone', 'NotFoundError') }
        const other = diskFile('other.json')
        picker.showSaveFilePicker = async () => other
        await app.saveDatabase()
        expect(JSON.parse(other.text).trades).toHaveLength(1)
    })

    it('asks for a file after New Database, instead of emptying the old one', async () => {
        const file = await saveAndReload()
        const before = file.text
        app.newDatabase()
        const other = diskFile('other.json')
        picker.showSaveFilePicker = async () => other
        await app.saveDatabase()
        expect(file.text).toBe(before)
        expect(JSON.parse(other.text).trades).toEqual([])
    })
})

it.each([
    ['no IndexedDB', undefined],
    ['a blocked one', { open: () => { throw new Error('blocked') } }],
    ['one that fails', { open: () => { const request: TestContext = { error: new Error('no') }; queueMicrotask(() => request.onerror()); return request } }]
])('with %s, saving works and asks for the file again after a reload', async (_, indexedDB) => {
    vi.stubGlobal('indexedDB', indexedDB)
    await saveAndReload()
    await app.saveDatabase()
    expect(picker.showSaveFilePicker).toHaveBeenCalledTimes(2)
    expect(app.notices).toEqual(['success: Database saved successfully!'])
})
