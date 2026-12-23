// src/database/file-memory.ts — remembers the open database file across reloads. File handles
// cannot be stored as text, so this one record lives in IndexedDB. Without it the app still
// works: the user picks the file again.

const DATABASE = 'GammaLedgerFiles'
const STORE = 'files'
const OPEN_FILE = 'open'

/** A file on the user's computer, as the browser's file dialogs hand it out. */
export interface PickerFileHandle {
    name: string
    getFile(): Promise<File>
    createWritable(): Promise<{ write(data: unknown): Promise<void>; close(): Promise<void> }>
    /** Chrome and Edge only: asks the user again after a reload. */
    requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
}

const isFileHandle = (value: unknown): value is PickerFileHandle =>
    Boolean(value && typeof value === 'object' && 'name' in value && 'getFile' in value && 'createWritable' in value);

function finished<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** Resolves undefined when the browser has no usable IndexedDB (e.g. some private modes). */
async function withStore<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    try {
        const opening = indexedDB.open(DATABASE, 1);
        opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE); };
        const database = await finished(opening);
        try {
            return await finished(use(database.transaction(STORE, mode).objectStore(STORE)));
        } finally {
            database.close();
        }
    } catch (error) {
        console.warn('The open file could not be remembered:', error);
        return undefined;
    }
}

export async function rememberFile(handle: PickerFileHandle): Promise<void> {
    await withStore('readwrite', store => store.put(handle, OPEN_FILE));
}

/**
 * The remembered file, if it has this name and still exists. Asks the user for permission when the
 * browser wants that; a refusal ends the save like a cancelled file dialog (AbortError).
 */
export async function recallFile(name: string): Promise<PickerFileHandle | null> {
    const handle: unknown = await withStore('readonly', store => store.get(OPEN_FILE));
    if (!isFileHandle(handle) || handle.name !== name) return null;
    if (handle.requestPermission && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') {
        throw new DOMException('No permission to write to the file', 'AbortError');
    }
    try {
        await handle.getFile();
        return handle;
    } catch {
        return null;
    }
}
