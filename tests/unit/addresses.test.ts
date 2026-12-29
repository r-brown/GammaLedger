// @vitest-environment jsdom
// Every page has its own address, so Back, Forward and bookmarks work.
import { beforeEach, expect, it, vi } from 'vitest'
import { followAddress, setAddress, viewFromAddress } from '../../src/ui/addresses'

beforeEach(() => history.replaceState(null, '', '/app/'))

it.each([['#/watchlist', 'watchlist'], ['#/trades-list', 'trades-list'], ['#/nothing', null], ['#main-content', null], ['', null], ['#/toString', null]])(
    'the address %s opens %s', (address, view) => expect(viewFromAddress(address)).toBe(view))

it('a new page is a new step in the history, the same page is not', () => {
    const steps = history.length
    setAddress('watchlist')
    setAddress('watchlist')
    expect([location.hash, history.length]).toEqual(['#/watchlist', steps + 1])
})

it('the first page replaces the address the app was opened with', () => {
    const steps = history.length
    setAddress('dashboard', { replace: true })
    expect([location.hash, history.length]).toEqual(['#/dashboard', steps])
})

it('Back opens the page before, and a jump inside the page changes nothing', () => {
    const app = { currentView: 'settings', receiveIdea: vi.fn(), showView: vi.fn() }
    followAddress.call(app)
    history.replaceState(null, '', '#/watchlist')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(app.showView.mock.calls).toEqual([['watchlist']])
    history.replaceState(null, '', '#main-content')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(app.showView).toHaveBeenCalledTimes(1)
})
