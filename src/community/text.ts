// Text that a person typed, or that came with a link.

/** Control characters, and invisible ones that can reorder or hide text. Line breaks stay. */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g

/** At most `limit` characters, without cutting an emoji in half. */
function shorten(text: string, limit: number): string {
    return text.length <= limit ? text : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
}

export function cleanText(value: unknown, limit: number): string {
    const text = String(value ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(HIDDEN, '').replace(/\n{3,}/g, '\n\n').trim()
    return shorten(text, limit)
}

export const cleanLine = (value: unknown, limit: number): string => cleanText(String(value ?? '').replace(/\s+/g, ' '), limit)
