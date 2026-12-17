// src/ui/charts/chart-theme.ts — chart colours read from the CSS theme tokens.
// ECharts draws on canvas, so it needs resolved values and a redraw on theme change.

function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

export function axisTextColor(): string {
  return token('--color-text-secondary', '#626c71')
}

export function cumulativeColor(): string {
  return token('--color-chart-cumulative', '#534ab7')
}

/** Calls `redraw` when the in-app toggle or the OS setting changes the theme. */
export function watchThemeChanges(redraw: () => void): void {
  new MutationObserver(redraw).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-color-scheme']
  })
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw)
}
