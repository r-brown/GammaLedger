// src/integrations/llm/json.ts — answers in JSON: asking for them with a schema, and lenient
// recovery from the reply (plain, fenced, or embedded).

import { LLMError, type LLMJsonSchema, type LLMProvider, type LLMRequest, type LLMResponse } from './types.js'

/**
 * Asks for an answer that follows `schema`, where the model can. A host that rejects the schema is
 * asked again without it: the prompt describes the shape too. A cut-off answer is refused, since
 * half a list can look complete.
 */
export async function completeJson(provider: LLMProvider, request: LLMRequest, schema: LLMJsonSchema): Promise<LLMResponse> {
    let response: LLMResponse
    if (provider.capabilities(provider.activeModel()).structuredOutput) {
        try {
            response = await provider.complete({ ...request, responseSchema: schema })
        } catch (error) {
            const refused = error instanceof LLMError && (error.kind === 'model_unavailable' || error.status === 400)
            if (!refused) throw error
            response = await provider.complete(request)
        }
    } else {
        response = await provider.complete(request)
    }
    if (response.truncated) {
        throw new LLMError('cut_off', 'the answer hit the output limit')
    }
    return response
}

export function parseJsonLenient(content: string): unknown {
    const trimmed = (content || '').trim()
    try {
        return JSON.parse(trimmed)
    } catch {
        const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim()
        if (fenced) {
            return JSON.parse(fenced)
        }
        const start = trimmed.indexOf('{')
        const end = trimmed.lastIndexOf('}')
        if (start !== -1 && end > start) {
            return JSON.parse(trimmed.slice(start, end + 1))
        }
        throw new Error('Model reply was not valid JSON.')
    }
}
