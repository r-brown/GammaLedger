// Reading the XML of an OFX file, without the browser's parser.

export interface OfxElementNode {
    tagName: string
    children: OfxElementNode[]
    textContent: string
    getElementsByTagName(tagName: string): OfxElementNode[]
}

class ParsedOfxElement implements OfxElementNode {
    readonly tagName: string
    readonly children: ParsedOfxElement[] = []
    private readonly contentParts: Array<string | ParsedOfxElement> = []

    constructor(tagName: string) {
        this.tagName = normalizeOfxTagName(tagName);
    }

    appendChild(child: ParsedOfxElement): void {
        this.children.push(child);
        this.contentParts.push(child);
    }

    appendText(value: string): void {
        if (value) {
            this.contentParts.push(decodeXmlEntities(value));
        }
    }

    get textContent(): string {
        return this.contentParts
            .map(part => typeof part === 'string' ? part : part.textContent)
            .join('');
    }

    getElementsByTagName(tagName: string): ParsedOfxElement[] {
        const normalizedTagName = normalizeOfxTagName(tagName);
        const matches: ParsedOfxElement[] = [];

        const visit = (node: ParsedOfxElement): void => {
            node.children.forEach((child) => {
                if (child.tagName === normalizedTagName) {
                    matches.push(child);
                }
                visit(child);
            });
        };

        visit(this);
        return matches;
    }
}

const ACTIVE_BROWSER_TAG_NAMES = new Set([
    'BASE',
    'BODY',
    'BUTTON',
    'EMBED',
    'FORM',
    'FRAME',
    'FRAMESET',
    'HTML',
    'IFRAME',
    'IMG',
    'INPUT',
    'LINK',
    'MATH',
    'META',
    'OBJECT',
    'OPTION',
    'SCRIPT',
    'SELECT',
    'STYLE',
    'SVG',
    'TEXTAREA'
]);

const URL_ATTRIBUTE_NAMES = new Set([
    'ACTION',
    'FORMACTION',
    'HREF',
    'SRC',
    'XLINK:HREF'
]);

function normalizeOfxTagName(tagName: string): string {
    return tagName.trim().toUpperCase();
}

function isValidXmlCodePoint(codePoint: number): boolean {
    return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff;
}

function decodeXmlEntities(value: string): string {
    let decoded = '';
    let cursor = 0;
    while (cursor < value.length) {
        const ampIndex = value.indexOf('&', cursor);
        if (ampIndex === -1) {
            decoded += value.slice(cursor);
            break;
        }

        decoded += value.slice(cursor, ampIndex);
        const semiIndex = value.indexOf(';', ampIndex + 1);
        if (semiIndex === -1) {
            decoded += value.slice(ampIndex);
            break;
        }

        const entity = value.slice(ampIndex + 1, semiIndex);
        const replacement = decodeXmlEntity(entity);
        decoded += replacement ?? value.slice(ampIndex, semiIndex + 1);
        cursor = semiIndex + 1;
    }
    return decoded;
}

function decodeXmlEntity(entity: string): string | null {
    const normalized = entity.toLowerCase();
    if (normalized === 'amp') return '&';
    if (normalized === 'apos') return "'";
    if (normalized === 'gt') return '>';
    if (normalized === 'lt') return '<';
    if (normalized === 'quot') return '"';
    if (normalized.startsWith('#x')) {
        const codePoint = Number.parseInt(normalized.slice(2), 16);
        return isValidXmlCodePoint(codePoint) ? String.fromCodePoint(codePoint) : null;
    }
    if (normalized.startsWith('#')) {
        const codePoint = Number.parseInt(normalized.slice(1), 10);
        return isValidXmlCodePoint(codePoint) ? String.fromCodePoint(codePoint) : null;
    }
    return null;
}

function isWhitespace(value: string, index: number): boolean {
    const char = value.charCodeAt(index);
    return char === 9 || char === 10 || char === 12 || char === 13 || char === 32;
}

function skipWhitespace(value: string, index: number, end: number): number {
    let cursor = index;
    while (cursor < end && isWhitespace(value, cursor)) {
        cursor += 1;
    }
    return cursor;
}

function isAsciiLetter(code: number): boolean {
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isNameStart(value: string, index: number): boolean {
    const code = value.charCodeAt(index);
    return isAsciiLetter(code) || code === 95;
}

function isNameChar(value: string, index: number): boolean {
    const code = value.charCodeAt(index);
    return isNameStart(value, index) || (code >= 48 && code <= 57) || code === 45 || code === 46 || code === 58;
}

function readName(value: string, index: number, end: number): { name: string, end: number } {
    if (index >= end || !isNameStart(value, index)) {
        throw new Error('Unable to parse OFX document.');
    }

    let cursor = index + 1;
    while (cursor < end && isNameChar(value, cursor)) {
        cursor += 1;
    }

    return {
        name: normalizeOfxTagName(value.slice(index, cursor)),
        end: cursor
    };
}

function assertSafeOfxTagName(tagName: string): void {
    if (ACTIVE_BROWSER_TAG_NAMES.has(tagName)) {
        throw new Error('OFX document contains unsupported active markup.');
    }
}

function assertSafeOfxAttributeName(attributeName: string): void {
    if (
        URL_ATTRIBUTE_NAMES.has(attributeName) ||
        (attributeName.length > 2 && attributeName.startsWith('ON') && isAsciiLetter(attributeName.charCodeAt(2)))
    ) {
        throw new Error('OFX document contains unsupported active markup.');
    }
}

function readTag(xmlContent: string, openIndex: number): { end: number, tagName: string, closing: boolean, selfClosing: boolean } {
    const closeIndex = xmlContent.indexOf('>', openIndex + 1);
    const innerOpenIndex = xmlContent.indexOf('<', openIndex + 1);
    if (closeIndex === -1 || (innerOpenIndex !== -1 && innerOpenIndex < closeIndex)) {
        throw new Error('Unable to parse OFX document.');
    }

    let cursor = openIndex + 1;
    const closing = xmlContent.charAt(cursor) === '/';
    if (closing) {
        cursor += 1;
    }
    cursor = skipWhitespace(xmlContent, cursor, closeIndex);

    const nameToken = readName(xmlContent, cursor, closeIndex);
    const tagName = nameToken.name;
    assertSafeOfxTagName(tagName);
    cursor = skipWhitespace(xmlContent, nameToken.end, closeIndex);

    if (closing) {
        if (cursor !== closeIndex) {
            throw new Error('Unable to parse OFX document.');
        }
        return { end: closeIndex + 1, tagName, closing, selfClosing: false };
    }

    const selfClosing = readAttributes(xmlContent, cursor, closeIndex);
    return { end: closeIndex + 1, tagName, closing, selfClosing };
}

function readAttributes(xmlContent: string, index: number, end: number): boolean {
    let cursor = index;
    while (cursor < end) {
        cursor = skipWhitespace(xmlContent, cursor, end);
        if (cursor >= end) {
            return false;
        }

        if (xmlContent.charAt(cursor) === '/') {
            cursor = skipWhitespace(xmlContent, cursor + 1, end);
            if (cursor !== end) {
                throw new Error('Unable to parse OFX document.');
            }
            return true;
        }

        const attribute = readName(xmlContent, cursor, end);
        assertSafeOfxAttributeName(attribute.name);
        cursor = skipWhitespace(xmlContent, attribute.end, end);
        if (xmlContent.charAt(cursor) !== '=') {
            throw new Error('Unable to parse OFX document.');
        }

        cursor = skipWhitespace(xmlContent, cursor + 1, end);
        const quote = xmlContent.charAt(cursor);
        if (quote !== '"' && quote !== "'") {
            throw new Error('Unable to parse OFX document.');
        }

        cursor += 1;
        const valueEnd = xmlContent.indexOf(quote, cursor);
        if (valueEnd === -1 || valueEnd > end) {
            throw new Error('Unable to parse OFX document.');
        }
        cursor = valueEnd + 1;
    }

    return false;
}

function appendOfxText(parent: ParsedOfxElement | undefined, text: string): void {
    if (!text) {
        return;
    }
    if (!parent || text.includes('<')) {
        throw new Error('Unable to parse OFX document.');
    }
    if (parent.tagName === '#DOCUMENT') {
        if (text.trim()) {
            throw new Error('Unable to parse OFX document.');
        }
        return;
    }
    parent.appendText(text);
}

export function parseOfxXmlDocument(xmlContent: string): ParsedOfxElement {
    const documentNode = new ParsedOfxElement('#document');
    const stack: ParsedOfxElement[] = [documentNode];
    let cursor = 0;

    while (cursor < xmlContent.length) {
        const tokenStart = xmlContent.indexOf('<', cursor);
        if (tokenStart === -1) {
            appendOfxText(stack[stack.length - 1], xmlContent.slice(cursor));
            break;
        }

        const parent = stack[stack.length - 1];
        const text = xmlContent.slice(cursor, tokenStart);
        appendOfxText(parent, text);

        if (xmlContent.startsWith('<!--', tokenStart)) {
            const commentEnd = xmlContent.indexOf('-->', tokenStart + 4);
            if (commentEnd === -1) {
                throw new Error('Unable to parse OFX document.');
            }
            cursor = commentEnd + 3;
            continue;
        }

        if (xmlContent.startsWith('<?', tokenStart)) {
            const processingInstructionEnd = xmlContent.indexOf('?>', tokenStart + 2);
            if (processingInstructionEnd === -1) {
                throw new Error('Unable to parse OFX document.');
            }
            cursor = processingInstructionEnd + 2;
            continue;
        }

        if (xmlContent.startsWith('<![CDATA[', tokenStart)) {
            const cdataEnd = xmlContent.indexOf(']]>', tokenStart + 9);
            if (cdataEnd === -1) {
                throw new Error('Unable to parse OFX document.');
            }
            const cdataText = xmlContent.slice(tokenStart + 9, cdataEnd);
            if (!parent || (parent === documentNode && cdataText.trim())) {
                throw new Error('Unable to parse OFX document.');
            }
            if (parent !== documentNode) {
                parent.appendText(cdataText);
            }
            cursor = cdataEnd + 3;
            continue;
        }

        if (xmlContent.startsWith('<!', tokenStart)) {
            throw new Error('OFX document contains unsupported XML declarations.');
        }

        const tag = readTag(xmlContent, tokenStart);

        if (tag.closing) {
            const current = stack.pop();
            if (!current || current.tagName !== tag.tagName || current === documentNode) {
                throw new Error('Unable to parse OFX document.');
            }
        } else {
            if (parent === documentNode && documentNode.children.length > 0) {
                throw new Error('Unable to parse OFX document.');
            }
            const child = new ParsedOfxElement(tag.tagName);
            parent?.appendChild(child);
            if (!tag.selfClosing) {
                stack.push(child);
            }
        }

        cursor = tag.end;
    }

    if (stack.length !== 1) {
        throw new Error('Unable to parse OFX document.');
    }

    const root = documentNode.children[0];
    if (!root || root.tagName !== 'OFX') {
        throw new Error('Invalid OFX file: missing OFX root.');
    }

    return documentNode;
}
