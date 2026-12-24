// @vitest-environment jsdom
// How an empty journal begins.
import { beforeEach, expect, it } from 'vitest'
import { updateEmptyJournal } from '../../src/ui/dashboard/empty-journal'

beforeEach(() => {
    document.body.innerHTML = '<main id="main-content"><section id="empty-journal" hidden></section></main>'
})

it.each([
    [[], 'dashboard', true], [[], 'trades-list', true], [[], 'credit-playbook', true],
    [[], 'settings', false], [[{ id: 'T1' }], 'dashboard', false]
])('with %j trades on the page %s, ways to begin are shown: %s', (trades, currentView, shown) => {
    updateEmptyJournal.call({ trades, currentView })
    expect(document.querySelector<HTMLElement>('#empty-journal')!.hidden).toBe(!shown)
    expect(document.querySelector('main')!.classList.contains('is-empty-journal')).toBe(shown)
})
