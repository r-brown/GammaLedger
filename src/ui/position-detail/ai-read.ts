// The AI part of the detail panel: the "Ask coach" button and the short read.

import type { AIReadView, AskCoachRequest } from '../../types/ai.js'
import type { PanelAIHost, PositionDetailPanelContext } from './context'
import { attachScorePillTooltip, el, txt } from './dom'

/**
 * Ask Coach control (01/01a): 'row' is the compact grid-row button, 'card' the detail-card one.
 * Null without a configured AI provider (G2). The host loads missing research data itself, so the
 * button only shows a busy state while that happens.
 */
export function createAskCoachButton(context: PanelAIHost, request: AskCoachRequest, variant: 'row' | 'card'): HTMLButtonElement | null {
  if (!context.askCoachAboutTicker || !context.isAIConfigured?.()) return null
  const button = el('button', variant === 'row' ? 'ai-ask-row-btn' : 'btn btn--sm btn--secondary pdp-ask-coach') as HTMLButtonElement
  button.type = 'button'
  button.appendChild(txt(variant === 'row' ? '✨ AI' : '✨ Ask Coach'))
  const label = `Ask the AI Coach about ${request.ticker.toUpperCase()}`
  button.title = label
  button.setAttribute('aria-label', label)
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (button.disabled) return
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    button.title = 'Loading data…'
    void Promise.resolve(context.askCoachAboutTicker?.(request)).finally(() => {
      button.disabled = false
      button.removeAttribute('aria-busy')
      button.title = label
    })
  })
  return button
}

/** Detail-card Ask Coach button in the panel header. */
export function renderAskCoachButton(panelEl: HTMLElement, context: PositionDetailPanelContext, request: AskCoachRequest): void {
  const slot = panelEl.querySelector<HTMLElement>('[data-role="ai-actions"]')
  const button = slot ? createAskCoachButton(context, request, 'card') : null
  if (slot && button) slot.appendChild(button)
}

const AI_READ_STYLE: Record<AIReadView['display'], { emoji: string; label: string; cls: string }> = {
  favorable: { emoji: '🟢', label: 'AI: Favorable', cls: 'pdp-score-pill pdp-score-pill--bull' },
  neutral: { emoji: '🟡', label: 'AI: Neutral', cls: 'pdp-score-pill pdp-score-pill--neut' },
  unfavorable: { emoji: '🔴', label: 'AI: Unfavorable', cls: 'pdp-score-pill pdp-score-pill--bear' },
  mixed: { emoji: '🟡', label: 'AI: Mixed', cls: 'pdp-score-pill pdp-score-pill--neut' }
}

function renderAIReadPill(slot: HTMLElement, view: AIReadView, context: PositionDetailPanelContext, request: AskCoachRequest): void {
  slot.textContent = ''
  const style = AI_READ_STYLE[view.display]
  const pill = el('span', `${style.cls} pdp-score-pill--ai`)
  pill.appendChild(txt(`${style.emoji} ${style.label}`))
  slot.appendChild(pill)
  const pct = (p: number | undefined) => `${Math.round((p ?? 0) * 100)}%`
  const trust = view.calibrated && view.confidence !== null
    ? `${view.band} confidence (${pct(view.confidence)}), calibrated by JEV`
    : 'Single-model judgment (uncalibrated)'
  attachScorePillTooltip(
    pill,
    'AI verdict',
    'An instant judgment on how the four scores, momentum and the news/insider/analyst signals add up for selling puts or covered calls over the next 30–45 days. Advisory only.',
    [
      { label: 'Favorable / Neutral / Unfavorable', value: `${pct(view.probabilities.favorable)} / ${pct(view.probabilities.neutral)} / ${pct(view.probabilities.unfavorable)}` },
      { label: 'Trust', value: trust },
      { label: 'Engine', value: `${view.engine === 'jev' ? 'JEV (TypeSafe AI) via OpenRouter' : 'Your AI model'} · ${view.model}` },
      { label: 'Facts sent', value: 'Price, 4 scores, momentum, analyst/insider/earnings counts, 3 headlines' }
    ],
    [
      { label: '🟡 AI: Mixed', value: 'JEV\'s confidence is below 50%: no clear verdict' },
      { label: 'As of', value: view.asOf }
    ]
  )
  if (context.askCoachAboutTicker && context.isAIConfigured?.()) {
    const why = el('button', 'pdp-ai-why') as HTMLButtonElement
    why.type = 'button'
    why.appendChild(txt('Why?'))
    why.title = 'Ask the AI Coach to explain this verdict'
    why.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); context.askCoachAboutTicker?.(request) })
    slot.appendChild(why)
  }
}

/**
 * AI verdict next to Risk / Own? (28). A placeholder shows at once when a decision engine is
 * available (JEV via OpenRouter first); nothing at all without consent + a configured engine (G2).
 */
export function renderAIRead(panelEl: HTMLElement, context: PositionDetailPanelContext, request: AskCoachRequest): void {
  const slot = panelEl.querySelector<HTMLElement>('[data-role="ai-read"]')
  if (!slot || !context.requestAIRead || !context.isAIDecisionAvailable?.()) return
  const placeholder = el('span', 'pdp-score-pill pdp-score-pill--neut pdp-score-pill--ai pdp-score-pill--pending')
  placeholder.appendChild(txt('✨ AI …'))
  placeholder.title = 'Getting an AI verdict…'
  slot.textContent = ''
  slot.appendChild(placeholder)
  void context.requestAIRead(request.ticker).then((view) => {
    if (view) renderAIReadPill(slot, view, context, request)
    else slot.textContent = ''
  }, () => { slot.textContent = '' })
}
