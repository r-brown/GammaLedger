// @vitest-environment jsdom
// The top of the dashboard: what needs attention, and how an empty journal begins.
import { beforeEach, expect, it, vi } from 'vitest'
import { renderAttentionList } from '../../src/ui/dashboard/attention-list'
import { updateEmptyJournal } from '../../src/ui/dashboard/empty-journal'

beforeEach(() => {
    document.body.innerHTML = '<main id="main-content"><section id="empty-journal" hidden></section></main><section id="attention-list" hidden></section>'
})
const list = () => document.querySelector<HTMLElement>('#attention-list')!
const item = (tradeId: string, severity: number, reasons = ['expires today']) => ({
    tradeId, ticker: `T${tradeId}`, strategy: 'Wheel', severity, dte: 0, reasons,
    findings: reasons.map(reason => ({ severity, reason, action: 'Close it.' }))
})

it('lists what needs action, the urgent ones first, and opens the position on a click', () => {
    const open = vi.fn()
    renderAttentionList([item('1', 3, ['expires today', 'short 50P ITM by $2.00']), item('2', 2), item('3', 1)] as never, open)
    const rows = [...list().querySelectorAll('button')]
    expect(list().hidden).toBe(false)
    expect(rows.map(row => row.querySelector('.attention-row__ticker')!.textContent)).toEqual(['T1', 'T2'])
    expect(rows[0].textContent).toContain('expires today, short 50P ITM by $2.00')
    expect(rows[0].textContent).toContain('Act now')
    rows[1].click()
    expect(open.mock.calls).toEqual([['2']])
})

it('shows five and counts the rest', () => {
    renderAttentionList(Array.from({ length: 8 }, (_, index) => item(String(index), 2)) as never, vi.fn())
    expect(list().querySelectorAll('button')).toHaveLength(5)
    expect(list().textContent).toContain('3 more are marked in the table')
})

it('is not there when nothing is urgent', () => {
    renderAttentionList([item('3', 1)] as never, vi.fn())
    expect(list().hidden).toBe(true)
})

it('shows names from the file as text', () => {
    renderAttentionList([{ ...item('1', 3), ticker: '<b>x</b>' }] as never, vi.fn())
    expect(list().querySelector('b')).toBeNull()
})

it.each([
    [[], 'dashboard', true], [[], 'trades-list', true], [[], 'credit-playbook', true],
    [[], 'settings', false], [[{ id: 'T1' }], 'dashboard', false]
])('with %j trades on the page %s, ways to begin are shown: %s', (trades, currentView, shown) => {
    updateEmptyJournal.call({ trades, currentView })
    expect(document.querySelector<HTMLElement>('#empty-journal')!.hidden).toBe(!shown)
    expect(document.querySelector('main')!.classList.contains('is-empty-journal')).toBe(shown)
})
