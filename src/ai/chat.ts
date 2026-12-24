// The AI chat: messages, quick prompts and requests.

import type { DraftLegExtraction } from './draft-leg-extraction.js'
import type { AIReply } from './insights-agent.js'
import { describeLLMError, type LLMProvider, type LLMUsage } from '../integrations/llm/types.js'
import { formatGroundingBadge, formatReplyUsage, summarizeSessionUsage } from './usage-format.js'
import { groundAnswer } from './grounding.js'
import { buildChartOption, splitChartBlocks, type ChartColors, type ChartSpec } from './chart-blocks.js'
import { maskScanBlockWhileStreaming, renderScanTable } from './scan-table.js'
import { disposeChartInstance, renderEChart } from '../ui/charts/echarts.js'
import type { GroundingResult } from '../types/ai.js'
import type { ConsentRequirement } from '../core/consent.js'

interface AIChatContext {
    aiAgent: AIAgent | null
    aiChatMessages: ChatMessage[]
    aiChatSessionId: number | null
    aiChatPendingRequest: boolean | Promise<unknown> | null
    aiChatAbortController: AbortController | null
    updateAIChatComposer(): void
    aiChatOpen: boolean
    aiChatStreamFrame: number | null
    /** ECharts instances painted into the history; disposed before every re-render. */
    aiChatCharts: Array<{ dispose(): void }>
    /** Click handlers for message action buttons, by action id. */
    aiChatActionHandlers: Map<string, () => void>
    updateAIChatStreamingMessage(id: string, text: string): void
    renderAIChatMessages(): void
    appendAIChatMessage(sender: string, text: string, options?: Record<string, unknown>): string | null
    calculateAdvancedStats(): Record<string, unknown>
    hasAICoachConsent(requirement?: ConsentRequirement): boolean
    promptAICoachConsent(nextAction?: (() => void) | null, requirement?: ConsentRequirement): boolean
    handleAIChatSubmit(): Promise<void>
    handleAIQuickPrompt(prompt: string, options?: AIQuickPromptOptions): Promise<void>
    toggleAIChat(forceOpen?: boolean | null): void
    getAIChatDisplayName(): string
    getActiveLLMProvider(): LLMProvider
    renderMarkdownToHTML(text: string): string
    updateAIChatHeader(): void
}

export interface ChatMessage {
    id: string
    sender: 'ai' | 'user'
    text: string
    timestamp: Date
    pending: boolean
    streaming?: boolean
    usage?: LLMUsage | null
    model?: string | null
    /** Numeric grounding of a canned-prompt answer (roadmap 10/04). */
    trust?: GroundingResult | null
    /** Full question sent to the model when the bubble shows a short label; history resends it. */
    requestText?: string | null
    /** Buttons under an app message (e.g. Scan now / Cancel while data is collected). */
    actions?: ChatAction[] | null
}

/** A button under a chat message; the click runs aiChatActionHandlers.get(id). */
export interface ChatAction {
    id: string
    label: string
    variant?: 'primary' | 'secondary'
}

export interface AIAgent {
    updateContext(ctx: Record<string, unknown>): void
    getGreeting(): string
    generateResponse(query: string, options?: Record<string, unknown>): Promise<AIReply | string> | string
    extractDraftLegsFromImage?(input: {
        mimeType: string
        data: string
        metadata?: Record<string, unknown>
    }): Promise<DraftLegExtraction>
}

interface AIQuickPromptOptions {
    promptType?: string | null
    /** Short label shown in the user bubble instead of the (long) prompt. */
    displayText?: string | null
    consent?: ConsentRequirement
    /** Extra facts sent with the request that the answer's numbers may also come from. */
    groundingJson?: string | null
    /** Rewrites the finished answer before it is shown (the Watchlist scan merges its table here). */
    transformReply?: ((text: string) => string) | null
}

/** Canned prompts whose answers are checked against the snapshot they were built from. */
const GROUNDED_PROMPTS = new Set(['portfolio_health', 'risk_check', 'strategy_ideas', 'watchlist_scan']);

function normalizeAIReply(reply: AIReply | string): AIReply {
    return typeof reply === 'string' ? { text: reply, usage: null, model: null, snapshotJson: null } : reply;
}

function readChartColors(): ChartColors {
    const css = getComputedStyle(document.documentElement);
    const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    return {
        text: v('--color-text-secondary', '#6b7280'),
        grid: v('--color-border', '#e5e7eb'),
        positive: v('--color-success', '#16a34a'),
        negative: v('--color-error', '#dc2626'),
        line: v('--color-primary', '#2563eb')
    };
}

/** Markdown with ```chart blocks → markdown parts plus chart holders (charts drawn after insertion). */
function paintAIBubble(this: AIChatContext, bubble: HTMLElement, text: string, pending: Array<{ el: HTMLElement; spec: ChartSpec }>): void {
    const segments = splitChartBlocks(text);
    if (!segments.some(segment => segment.kind !== 'md')) {
        bubble.innerHTML = this.renderMarkdownToHTML(text);
        return;
    }
    for (const segment of segments) {
        if (segment.kind === 'md') {
            const part = document.createElement('div');
            part.innerHTML = this.renderMarkdownToHTML(segment.text);
            bubble.appendChild(part);
            continue;
        }
        if (segment.kind === 'scan') {
            bubble.appendChild(renderScanTable(segment.table));
            continue;
        }
        const figure = document.createElement('figure');
        figure.className = 'ai-chat__figure';
        const caption = document.createElement('figcaption');
        caption.className = 'ai-chat__chart-title';
        caption.textContent = segment.spec.title;
        const holder = document.createElement('div');
        holder.className = 'ai-chat__chart';
        holder.setAttribute('role', 'img');
        holder.setAttribute('aria-label', segment.spec.title);
        figure.appendChild(caption);
        figure.appendChild(holder);
        bubble.appendChild(figure);
        pending.push({ el: holder, spec: segment.spec });
    }
}

export function setupAIChatResizeHandle(): void {
    const panel = document.getElementById('ai-chat-panel');
    const handle = (document.getElementById('ai-chat-resize-handle') || panel?.querySelector('.ai-chat__resize-handle')) as HTMLElement | null;

    if (!panel || !handle || handle.dataset.initialized === 'true') {
        if (handle) {
            handle.dataset.initialized = 'true';
        }
        return;
    }

    const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

    const state = {
        resizing: false,
        startX: 0,
        startY: 0,
        startWidth: 0,
        startHeight: 0,
        maxWidth: 0,
        maxHeight: 0,
        minWidth: 280,
        minHeight: 280,
        rightMargin: 24,
        bottomMargin: 24,
        viewportPadding: 24
    };

    const stopResizing = (event?: PointerEvent): void => {
        if (!state.resizing) {
            return;
        }

        state.resizing = false;
        panel.classList.remove('ai-chat__panel--resizing');

        if (event) {
            try {
                handle.releasePointerCapture(event.pointerId);
            } catch (_error) {
                // Pointer may already be released; ignore.
            }
        }

        document.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('pointerup', stopResizing as EventListener);
        document.removeEventListener('pointercancel', stopResizing as EventListener);
    };

    const onPointerMove = (moveEvent: PointerEvent): void => {
        if (!state.resizing) {
            return;
        }

        moveEvent.preventDefault();

        const deltaX = moveEvent.clientX - state.startX;
        const deltaY = moveEvent.clientY - state.startY;

        const nextWidth = clamp(state.startWidth - deltaX, state.minWidth, state.maxWidth);
        const nextHeight = clamp(state.startHeight - deltaY, state.minHeight, state.maxHeight);

        panel.style.width = `${nextWidth}px`;
        panel.style.height = `${nextHeight}px`;
    };

    handle.addEventListener('pointerdown', (event: PointerEvent) => {
        if (event.button !== 0 && event.pointerType !== 'touch') {
            return;
        }

        event.preventDefault();

        const rect = panel.getBoundingClientRect();

        state.resizing = true;
        state.startX = event.clientX;
        state.startY = event.clientY;
        state.startWidth = rect.width;
        state.startHeight = rect.height;
        state.rightMargin = Math.max(state.viewportPadding, Math.round(window.innerWidth - rect.right));
        state.bottomMargin = Math.max(state.viewportPadding, Math.round(window.innerHeight - rect.bottom));
        state.maxWidth = Math.max(state.minWidth, window.innerWidth - state.rightMargin - state.viewportPadding);
        state.maxHeight = Math.max(state.minHeight, window.innerHeight - state.bottomMargin - state.viewportPadding);

        panel.classList.add('ai-chat__panel--resizing');
        panel.style.removeProperty('transform');

        try {
            handle.setPointerCapture(event.pointerId);
        } catch (_error) {
            // Not all pointers support capture; ignore.
        }

        document.addEventListener('pointermove', onPointerMove, { passive: false });
        document.addEventListener('pointerup', stopResizing as EventListener);
        document.addEventListener('pointercancel', stopResizing as EventListener);
    });

    handle.dataset.initialized = 'true';
}

export function initializeAIChat(this: AIChatContext): void {
    this.updateAIChatHeader();
    if (!this.aiAgent) {
        this.aiChatMessages = [];
        return;
    }

    const snapshot = this.calculateAdvancedStats();
    this.aiAgent.updateContext({
        stats: snapshot,
        openTrades: (snapshot as { openTradesList?: unknown[] }).openTradesList
    });

    this.aiChatAbortController?.abort();
    this.aiChatSessionId = Date.now();
    this.aiChatMessages = [];
    this.aiChatPendingRequest = false;

    const greeting = this.aiAgent.getGreeting();
    if (greeting) {
        this.appendAIChatMessage('ai', greeting);
    } else {
        this.renderAIChatMessages();
    }
}

export function toggleAIChat(this: AIChatContext, forceOpen: boolean | null = null): void {
    const panel = document.getElementById('ai-chat-panel');
    const toggles = document.querySelectorAll('#ai-chat-toggle, #ai-chat-corner');
    const input = document.getElementById('ai-chat-input') as HTMLInputElement | null;
    if (!panel || !toggles.length) {
        return;
    }

    const shouldOpen = forceOpen === null ? panel.classList.contains('hidden') : Boolean(forceOpen);

    if (shouldOpen) {
        if (!this.hasAICoachConsent()) {
            this.promptAICoachConsent(() => this.toggleAIChat(true));
            return;
        }
        panel.classList.remove('hidden');
        panel.setAttribute('aria-hidden', 'false');
        toggles.forEach(toggle => toggle.setAttribute('aria-expanded', 'true'));
        this.aiChatOpen = true;
        if (input) {
            setTimeout(() => input.focus(), 80);
        }
    } else {
        panel.classList.add('hidden');
        panel.setAttribute('aria-hidden', 'true');
        toggles.forEach(toggle => toggle.setAttribute('aria-expanded', 'false'));
        this.aiChatOpen = false;
    }
}

/** Shared by typed questions and quick prompts: placeholder → streamed reply → final render. */
async function runAIChatRequest(
    this: AIChatContext,
    query: string,
    promptType: string | null,
    groundingJson: string | null = null,
    transformReply: ((text: string) => string) | null = null
): Promise<void> {
    const placeholderId = this.appendAIChatMessage('ai', 'Analyzing your portfolio...', { pending: true });
    // The question being asked is sent as the final request turn, so it is not part of the history.
    const historySnapshot = this.aiChatMessages
        .filter(message => message.id !== placeholderId)
        .slice(0, -1)
        .slice(-10)
        .map(message => ({ ...message }));
    const sessionId = this.aiChatSessionId;
    const isCurrentSession = () => this.aiChatSessionId === sessionId;

    const controller = new AbortController();
    this.aiChatAbortController = controller;
    this.aiChatPendingRequest = true;
    this.updateAIChatComposer();

    try {
        const onDelta = (text: string) => {
            if (placeholderId && isCurrentSession()) {
                this.updateAIChatStreamingMessage(placeholderId, text);
            }
        };
        const reply = this.aiAgent
            ? normalizeAIReply(await this.aiAgent.generateResponse(query, { history: historySnapshot, promptType, onDelta, signal: controller.signal }))
            : normalizeAIReply('AI assistant is unavailable at the moment.');
        // A provider switch or key change mid-reply starts a new session; drop the late answer.
        if (!isCurrentSession()) {
            return;
        }
        const trust = promptType && GROUNDED_PROMPTS.has(promptType) && reply.snapshotJson && !reply.stopped
            ? groundAnswer(reply.text, groundingJson ? `[${reply.snapshotJson},${groundingJson}]` : reply.snapshotJson)
            : null;
        let text = reply.text;
        if (transformReply && !reply.stopped) {
            try {
                text = transformReply(text);
            } catch (error) {
                console.warn('Could not post-process the AI reply:', error);
            }
        }
        this.appendAIChatMessage('ai', text, { replaceId: placeholderId, pending: false, usage: reply.usage, model: reply.model, trust });
    } catch (error) {
        if (!isCurrentSession()) {
            return;
        }
        const providerName = this.getActiveLLMProvider().displayName;
        const fallback = `Sorry, I could not reach ${providerName} right now.`;
        this.appendAIChatMessage('ai', `${fallback} ${describeLLMError(error, providerName)}`, { replaceId: placeholderId, pending: false });
    } finally {
        if (this.aiChatAbortController === controller) {
            this.aiChatAbortController = null;
        }
        this.aiChatPendingRequest = false;
        this.updateAIChatComposer();
        const input = document.getElementById('ai-chat-input') as HTMLInputElement | null;
        input?.focus();
    }
}

/** Aborts the in-flight AI Coach request; the agent turns it into "Stopped.". */
export function stopAIChatRequest(this: AIChatContext): void {
    this.aiChatAbortController?.abort();
}

/** Swaps Send for Stop while a reply is in flight. */
export function updateAIChatComposer(this: AIChatContext): void {
    const stop = document.getElementById('ai-chat-stop');
    const send = document.querySelector<HTMLElement>('#ai-chat-form .ai-chat__send');
    const pending = Boolean(this.aiChatPendingRequest) && this.aiChatAbortController !== null;
    if (stop) stop.hidden = !pending;
    if (send) send.hidden = pending;
}

export async function handleAIChatSubmit(this: AIChatContext): Promise<void> {
    if (this.aiChatPendingRequest) {
        return;
    }

    const input = document.getElementById('ai-chat-input') as HTMLInputElement | null;
    if (!input) {
        return;
    }

    const query = input.value.trim();
    if (!query) {
        return;
    }

    if (!this.hasAICoachConsent()) {
        this.promptAICoachConsent(() => {
            if (!input.value.trim()) {
                input.value = query;
            }
            this.handleAIChatSubmit();
        });
        return;
    }

    this.appendAIChatMessage('user', query);
    input.value = '';

    await runAIChatRequest.call(this, query, null);
}

export async function handleAIQuickPrompt(
    this: AIChatContext,
    prompt: string,
    options: AIQuickPromptOptions = {}
): Promise<void> {
    if (this.aiChatPendingRequest || !prompt) {
        return;
    }

    if (!this.hasAICoachConsent(options.consent)) {
        this.promptAICoachConsent(() => this.handleAIQuickPrompt(prompt, options), options.consent);
        return;
    }

    this.toggleAIChat(true);

    const input = document.getElementById('ai-chat-input') as HTMLInputElement | null;
    if (input) {
        input.value = '';
    }

    const display = options.displayText?.trim();
    this.appendAIChatMessage('user', display || prompt, { requestText: display ? prompt : null });

    await runAIChatRequest.call(this, prompt, options.promptType || null, options.groundingJson ?? null, options.transformReply ?? null);
}

export function appendAIChatMessage(
    this: AIChatContext,
    sender: string,
    text: string,
    options: { suppressRender?: boolean; replaceId?: string | null; id?: string | null; pending?: boolean; usage?: LLMUsage | null; model?: string | null; trust?: GroundingResult | null; requestText?: string | null; actions?: ChatAction[] | null } = {}
): string | null {
    const normalizedSender = sender === 'ai' ? 'ai' : 'user';
    const {
        suppressRender = false,
        replaceId = null,
        id = null,
        pending = false,
        usage = null,
        model = null,
        trust = null,
        requestText = null,
        actions = null
    } = options || {};

    if (!replaceId && (typeof text !== 'string' || text.length === 0)) {
        return null;
    }

    const timestamp = new Date();

    if (replaceId) {
        const index = this.aiChatMessages.findIndex(message => message.id === replaceId);
        if (index !== -1) {
            const existing = this.aiChatMessages[index];
            this.aiChatMessages[index] = {
                ...existing,
                sender: normalizedSender as 'ai' | 'user',
                text: text || '',
                timestamp,
                pending: Boolean(pending),
                streaming: false,
                usage,
                model,
                trust,
                actions
            };

            if (!suppressRender) {
                this.renderAIChatMessages();
            }

            return this.aiChatMessages[index].id;
        }
    }

    const entry: ChatMessage = {
        id: id || `${this.aiChatSessionId}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        sender: normalizedSender as 'ai' | 'user',
        text: text || '',
        timestamp,
        pending: Boolean(pending),
        streaming: false,
        usage,
        model,
        trust,
        requestText,
        actions
    };

    this.aiChatMessages = [...this.aiChatMessages, entry].slice(-200);

    if (!suppressRender) {
        this.renderAIChatMessages();
    }

    return entry.id;
}

/** Updates one streaming bubble at most once per animation frame, without rebuilding the history. */
export function updateAIChatStreamingMessage(this: AIChatContext, id: string, text: string): void {
    const index = this.aiChatMessages.findIndex(message => message.id === id);
    if (index === -1) {
        return;
    }
    this.aiChatMessages[index] = { ...this.aiChatMessages[index], text, pending: false, streaming: true };
    if (this.aiChatStreamFrame !== null) {
        return;
    }
    this.aiChatStreamFrame = requestAnimationFrame(() => {
        this.aiChatStreamFrame = null;
        const message = this.aiChatMessages.find(entry => entry.id === id);
        const history = document.getElementById('ai-chat-history');
        const item = history?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
        const bubble = item?.querySelector<HTMLElement>('.ai-chat__bubble');
        // The final full render may already have landed; don't resurrect the caret.
        if (!message?.streaming || !history || !item || !bubble) {
            return;
        }
        const nearBottom = history.scrollHeight - history.scrollTop - history.clientHeight <= 48;
        item.classList.remove('ai-chat__message--pending');
        item.classList.add('ai-chat__message--streaming');
        bubble.removeAttribute('data-pending');
        bubble.innerHTML = this.renderMarkdownToHTML(maskScanBlockWhileStreaming(message.text));
        if (nearBottom) {
            history.scrollTop = history.scrollHeight;
        }
    });
}

export function renderAIChatMessages(this: AIChatContext): void {
    const history = document.getElementById('ai-chat-history');
    if (!history) {
        return;
    }

    this.aiChatCharts.forEach(chart => disposeChartInstance(chart));
    this.aiChatCharts = [];
    const pendingCharts: Array<{ el: HTMLElement; spec: ChartSpec }> = [];
    history.innerHTML = '';

    this.aiChatMessages.forEach(message => {
        const item = document.createElement('div');
        item.className = `ai-chat__message ai-chat__message--${message.sender}`;
        item.dataset.messageId = message.id;

        if (message.pending) {
            item.classList.add('ai-chat__message--pending');
        }

        if (message.streaming) {
            item.classList.add('ai-chat__message--streaming');
        }

        const label = document.createElement('span');
        label.textContent = message.sender === 'ai'
            ? this.getAIChatDisplayName()
            : 'You';
        item.appendChild(label);

        const bubble = document.createElement('div');
        bubble.className = 'ai-chat__bubble';
        if (message.pending) {
            bubble.setAttribute('data-pending', 'true');
        }
        if (message.sender === 'ai') {
            // Charts only on the final paint: a half-streamed JSON block can't render.
            if (message.pending || message.streaming) {
                bubble.innerHTML = this.renderMarkdownToHTML(maskScanBlockWhileStreaming(message.text));
            } else {
                paintAIBubble.call(this, bubble, message.text, pendingCharts);
            }
        } else {
            bubble.textContent = message.text;
        }
        item.appendChild(bubble);

        if (message.actions?.length) {
            const row = document.createElement('div');
            row.className = 'ai-chat__actions';
            message.actions.forEach(action => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = `btn btn--sm ${action.variant === 'primary' ? 'btn--primary' : 'btn--secondary'}`;
                button.textContent = action.label;
                button.addEventListener('click', () => this.aiChatActionHandlers.get(action.id)?.());
                row.appendChild(button);
            });
            item.appendChild(row);
        }

        if (message.sender === 'ai' && !message.pending && !message.streaming) {
            const usageLine = formatReplyUsage(message.usage, message.model);
            if (usageLine) {
                const footer = document.createElement('div');
                footer.className = 'ai-chat__usage';
                footer.textContent = usageLine;
                item.appendChild(footer);
            }
            if (message.trust && message.trust.checked > 0) {
                const badge = document.createElement('div');
                badge.className = 'ai-chat__trust';
                badge.textContent = formatGroundingBadge(message.trust);
                if (message.trust.unmatched.length) {
                    badge.title = `Not found in your data (may be derived, not wrong):\n${message.trust.unmatched.map(u => `${u.raw}: ${u.sentence}`).join('\n')}`;
                }
                item.appendChild(badge);
            }
        }

        history.appendChild(item);
    });

    const sessionUsage = document.getElementById('ai-chat-session-usage');
    if (sessionUsage) {
        const summary = summarizeSessionUsage(this.aiChatMessages);
        sessionUsage.textContent = summary;
        sessionUsage.hidden = !summary;
    }

    if (pendingCharts.length) {
        const colors = readChartColors();
        pendingCharts.forEach(({ el, spec }) => this.aiChatCharts.push(renderEChart(el, null, buildChartOption(spec, colors))));
    }

    history.scrollTop = history.scrollHeight;
}

export function updateAIChatHeader(this: AIChatContext): void {
    const titleEl = document.getElementById('ai-chat-title');
    const subtitleEl = document.getElementById('ai-chat-subtitle');

    if (!titleEl && !subtitleEl) {
        return;
    }

    if (titleEl) {
        titleEl.textContent = 'Portfolio AI Coach';
    }

    if (!subtitleEl) {
        return;
    }

    const provider = this.getActiveLLMProvider();
    const hasKey = provider.isConfigured();
    const hasConsent = this.hasAICoachConsent();

    if (!hasKey) {
        subtitleEl.textContent = '';
        const text1 = document.createTextNode(`Connect your ${provider.displayName} API key in `);
        const link = document.createElement('a');
        link.href = '#settings';
        link.className = 'ai-chat__settings-link';
        link.textContent = 'Settings';
        const text2 = document.createTextNode(' to get tailored analysis.');
        subtitleEl.appendChild(text1);
        subtitleEl.appendChild(link);
        subtitleEl.appendChild(text2);
    } else if (!hasConsent) {
        subtitleEl.textContent = 'Review and accept the AI Coach data-sharing notice to start asking questions.';
    } else {
        subtitleEl.textContent = 'Ask about your portfolio for AI-guided insights.';
    }
}
