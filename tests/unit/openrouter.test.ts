// What the app sends to OpenRouter and how it reads the answer. No request leaves the computer: fetch is replaced.
// Expected behaviour is from openrouter.ai/docs, read on 2026-12-23.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AIInsightsAgent } from '../../src/ai/insights-agent'
import { createJevProvider } from '../../src/integrations/decision/jev'
import { createLlmDecisionProvider } from '../../src/integrations/decision/llm-adapter'
import { buildOpenRouterBody, createOpenRouterProvider } from '../../src/integrations/llm/openrouter'
import { isValidOpenRouterModelId, parseOpenRouterModels } from '../../src/integrations/llm/openrouter-models'
import { describeLLMError, type LLMRequest } from '../../src/integrations/llm/types'

const request = (extra: Partial<LLMRequest> = {}): LLMRequest => ({
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], maxOutputTokens: 1000, temperature: 0.25, ...extra
})
const state = () => ({
    apiKey: 'made-up', model: 'anthropic/claude-sonnet-5.6', fallbackModels: [], dataCollection: 'deny' as 'deny' | 'allow',
    models: [], modelsLoading: null, modelsError: null
})
const provider = () => createOpenRouterProvider({ openRouter: state() })
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const answer = (content: string | null, finish_reason = 'stop') => json(200, { choices: [{ message: { content }, finish_reason }] })
const event = (content: string, finish_reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n\n`
const reply = (response: () => Response | Promise<Response>) => {
    const fetchMock = vi.fn(async (_url: string, _init: { body: string; signal: AbortSignal }) => response())
    vi.stubGlobal('fetch', fetchMock)
    return { sent: (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body), fetchMock }
}
/** The sentence the user reads when `run` fails. */
const complaint = async (run: Promise<unknown>) => describeLLMError(await run.then(() => 'no error', (error: unknown) => error), 'OpenRouter')

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('the request', () => {
    it('does not demand every parameter: models without "temperature" would refuse a structured answer', () => {
        const settings = { ...state(), modelMaxOutputTokens: null, modelContextLength: null }
        const body = buildOpenRouterBody(request({ responseSchema: { name: 'draft', schema: { type: 'object' } } }), settings, false)
        expect(body.provider).toEqual({ data_collection: 'deny' })
        expect(body.response_format).toMatchObject({ type: 'json_schema' })
        expect(body).not.toHaveProperty('usage')
    })
})

describe('the model list', () => {
    const model = (supported_parameters: string[]) => parseOpenRouterModels({ data: [{ id: 'a/b', supported_parameters }] })[0]

    it('counts only "structured_outputs" as following a schema', () => {
        expect(model(['structured_outputs', 'response_format']).structuredOutput).toBe(true)
        expect(model(['response_format']).structuredOutput).toBe(false)
    })

    it('accepts the "latest" aliases', () => {
        expect(isValidOpenRouterModelId('~anthropic/claude-sonnet-latest')).toBe(true)
        expect(isValidOpenRouterModelId('~typesafe/jev-latest')).toBe(true)
        expect(isValidOpenRouterModelId('~~a/b')).toBe(false)
        expect(isValidOpenRouterModelId('a/~b')).toBe(false)
    })
})

describe('refusals', () => {
    const refused = (status: number, message: string) => { reply(() => json(status, { error: { code: status, message } })); return complaint(provider().complete(request())) }

    it('repeats why credits were not enough, and what helps', async () => {
        const text = await refused(402, 'This request requires more credits, or fewer max_tokens.')
        expect(text).toContain('This request requires more credits, or fewer max_tokens.')
        expect(text).toContain('Max output tokens')
        expect(text).not.toContain('..')
    })

    it('says that the privacy setting can leave no provider', async () => {
        expect(await refused(503, 'No available model provider meets your routing requirements')).toContain("don't train on my data")
    })
})

describe('an answer that hits the output limit', () => {
    it('before any text says so, because hidden reasoning used it up', async () => {
        reply(() => answer(null, 'length'))
        expect(await complaint(provider().complete(request()))).toContain('Max output tokens')
        reply(() => new Response(event('', 'length')))
        expect(await complaint(provider().stream(request(), () => {}))).toContain('Max output tokens')
    })

    const agent = () => new AIInsightsAgent({
        getActiveLLMProvider: provider, buildCoachContext: () => '{}', getCapitalAtRisk: () => 0, formatCurrency: String
    })

    it('in the chat keeps the text and says it is cut off', async () => {
        reply(() => answer('Your risk is', 'length'))
        const { text } = await agent().generateResponse('hi')
        expect(text).toMatch(/^Your risk is\n\n_\(Cut off/)
        reply(() => answer('Your risk is low.'))
        expect((await agent().generateResponse('hi')).text).toBe('Your risk is low.')
    })

    it('is never read as a complete list of trades', async () => {
        reply(() => answer('{"legs":[],"warnings":[]}', 'length'))
        expect(await complaint(agent().extractDraftLegsFromImage({ mimeType: 'image/png', data: 'AAAA' }))).toContain('Max output tokens')
    })
})

describe('a slow answer', () => {
    it('may take longer than the time limit as long as it keeps arriving', async () => {
        vi.useFakeTimers()
        const encoder = new TextEncoder()
        let controller!: ReadableStreamDefaultController<Uint8Array>
        const body = new ReadableStream<Uint8Array>({ start: (c) => { controller = c } })
        const { fetchMock } = reply(() => new Response(body))
        const result = provider().stream(request(), () => {})
        for (const part of ['a', 'b', 'c']) {
            await vi.advanceTimersByTimeAsync(100_000)
            expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false)
            controller.enqueue(encoder.encode(event(part)))
        }
        await vi.advanceTimersByTimeAsync(119_000)
        expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false)
        controller.close()
        expect((await result).text).toBe('abc')
    })

    it('is given up after two minutes of silence', async () => {
        vi.useFakeTimers()
        vi.stubGlobal('fetch', (_url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')))
        }))
        const text = complaint(provider().stream(request(), () => {}))
        await vi.advanceTimersByTimeAsync(120_000)
        expect(await text).toContain('did not answer in time')
    })
})

describe('typed decisions', () => {
    const questions = { fits: { type: 'noul' as const, instructions: 'Still fits' } }

    it('from JEV obey the "don\'t train on my data" setting and report only the cost OpenRouter gives', async () => {
        const { sent, fetchMock } = reply(() => json(200, { answers: { fits: { noul: 0.8 } }, usage: { input_tokens: 1000 } }))
        const ask = (dataCollection: 'deny' | 'allow') => createJevProvider({ openRouter: { apiKey: 'made-up', dataCollection } }).decide({ state: {}, questions })
        const result = await ask('deny')
        await ask('allow')
        expect(fetchMock.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/decisions')
        expect(sent(0).provider).toEqual({ data_collection: 'deny' })
        expect(sent(1).provider).toEqual({ data_collection: 'allow' })
        expect(result.usage).toEqual({ inputTokens: 1000, costUsd: null })
    })

    it('from the chat model leave room for hidden reasoning', async () => {
        const { sent } = reply(() => answer('{"fits":{"answer":true}}'))
        const result = await createLlmDecisionProvider(provider()).decide({ state: {}, questions })
        expect(result.answers.fits).toEqual({ type: 'noul', noul: 1 })
        expect(sent().max_tokens).toBe(8192)
    })
})

describe('a model that refuses the answer schema', () => {
    const questions = { fits: { type: 'noul' as const, instructions: 'Still fits' } }
    const refusing = (status: number) => {
        const responses = [json(status, { error: { code: status, message: 'schema not supported' } }), answer('{"fits":{"answer":false}}')]
        return reply(() => responses.shift()!)
    }

    it.each([400, 404, 503])('is asked again without it (%s)', async (status) => {
        const { sent } = refusing(status)
        const result = await createLlmDecisionProvider(provider()).decide({ state: {}, questions })
        expect(sent(0)).toHaveProperty('response_format')
        expect(sent(1)).not.toHaveProperty('response_format')
        expect(result.answers.fits).toEqual({ type: 'noul', noul: 0 })
    })

    it('is not asked again when the reason is something else', async () => {
        const { fetchMock } = refusing(429)
        expect(await complaint(createLlmDecisionProvider(provider()).decide({ state: {}, questions }))).toContain('Rate-limited')
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })
})
