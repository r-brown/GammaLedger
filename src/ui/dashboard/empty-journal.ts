// A journal without trades shows how to begin instead of tables and figures full of zeros.

const VIEWS_ABOUT_TRADES = ['dashboard', 'trades-list', 'credit-playbook']

export function updateEmptyJournal(this: { trades: unknown[]; currentView: string }): void {
    const isEmpty = this.trades.length === 0 && VIEWS_ABOUT_TRADES.includes(this.currentView)
    const panel = document.getElementById('empty-journal')
    if (panel) panel.hidden = !isEmpty
    document.getElementById('main-content')?.classList.toggle('is-empty-journal', isEmpty)
}

export function setupEmptyJournal(this: { showView(view: string): void; loadDatabase(): Promise<void> }): void {
    document.getElementById('empty-journal-import')?.addEventListener('click', () => this.showView('import'))
    document.getElementById('empty-journal-add')?.addEventListener('click', () => this.showView('add-trade'))
    document.getElementById('empty-journal-load')?.addEventListener('click', () => void this.loadDatabase())
}
