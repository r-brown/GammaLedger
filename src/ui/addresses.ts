// Every page has an address such as #/watchlist, so Back, Forward, reload and bookmarks work.
// An address holds the name of a page and never anything from the journal.

const TITLES: ReadonlyMap<string, string> = new Map([
    ['dashboard', 'Dashboard'],
    ['watchlist', 'Watchlist'],
    ['trades-list', 'All Trades'],
    ['credit-playbook', 'Credit Playbook'],
    ['add-trade', 'Add Trade'],
    ['import', 'Import Trades'],
    ['settings', 'Settings']
])

export function titleOf(view: string): string {
    return TITLES.get(view) ?? 'GammaLedger'
}

/** The page an address names, or null when it names none. */
export function viewFromAddress(hash: string): string | null {
    const view = hash.startsWith('#/') ? hash.slice(2) : ''
    return TITLES.has(view) ? view : null
}

export function setAddress(view: string, { replace = false } = {}): void {
    const address = `#/${view}`
    if (location.hash === address) return
    if (replace) history.replaceState(null, '', address)
    else history.pushState(null, '', address)
}

/** Shows the page of the address whenever the user goes back or forward, or types another one. */
export function followAddress(this: { currentView: string; showView(view: string): void }): void {
    window.addEventListener('popstate', () => {
        const view = viewFromAddress(location.hash)
        if (view && view !== this.currentView) this.showView(view)
    })
}
