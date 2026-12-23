import { afterEach, expect, test, vi } from 'vitest'
import { renderRatioGauge } from '@ui/charts/dashboard-charts'
import { formatNumber } from '@utils/formatting'

afterEach(() => vi.unstubAllGlobals())

test('the gauge shows a dash, not 0.00, when there is no ratio', () => {
    const label = { textContent: '' }
    vi.stubGlobal('document', { getElementById: (id: string) => (id === 'value' ? label : null) })
    const render = (value: number | null) => renderRatioGauge.call(
        { formatNumber } as never, { chartKey: 'k', canvasId: 'missing', valueElementId: 'value', value } as never)
    render(null)
    expect(label.textContent).toBe('—')
    render(0.317)
    expect(label.textContent).toBe('0.32')
})
