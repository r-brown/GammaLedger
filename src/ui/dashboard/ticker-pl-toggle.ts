// Switches the profit-by-ticker card between chart and table.

interface TickerPLToggleContext {
    renderTickerPLChart(): void
    renderTickerPLTable(): void
}

export function initTickerPLToggle(this: TickerPLToggleContext): void {
    const controls = document.getElementById('tickerpl-view-toggle');
    if (!controls || controls.dataset.initialized === 'true') {
        return;
    }
    controls.addEventListener('click', (event) => {
        const target = event.target instanceof HTMLElement
            ? event.target.closest<HTMLElement>('button[data-tickerpl-view]')
            : null;
        if (!target) {
            return;
        }
        const view = target.dataset.tickerplView;
        controls.querySelectorAll<HTMLElement>('button[data-tickerpl-view]').forEach(button => {
            const active = button.dataset.tickerplView === view;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        });
        document.querySelectorAll<HTMLElement>('[data-tickerpl-panel]').forEach(panel => {
            panel.hidden = panel.dataset.tickerplPanel !== view;
        });
        if (view === 'table') {
            this.renderTickerPLTable();
        } else {
            this.renderTickerPLChart();
        }
    });
    controls.dataset.initialized = 'true';
}
