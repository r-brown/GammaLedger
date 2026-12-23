// What an empty table says: whether filters hide the trades, or there are none yet.

export function noRowsMessage(hasTrades: boolean, hidden: string): string {
    const text = hasTrades ? hidden : 'No trades yet. Use Add Trade or Import in the menu to begin.'
    return `<span class="ag-overlay-no-rows-center">${text}</span>`
}
