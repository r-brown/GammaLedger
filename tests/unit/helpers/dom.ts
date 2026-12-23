import { vi } from 'vitest'

/** The few DOM features the formula tooltip uses; enough to press its keys without a browser. */
export class FakeElement {
    id = ''; type = ''; className = ''; textContent = ''; innerHTML = ''
    dataset: Record<string, string> = {}
    style: Record<string, string> = {}
    children: FakeElement[] = []
    classes = new Set<string>()
    attributes: Record<string, string> = {}
    listeners: Record<string, (event: unknown) => void> = {}
    rect = { top: 0, bottom: 0, left: 0, width: 0, height: 0 }
    classList = { add: (name: string) => this.classes.add(name), remove: (name: string) => this.classes.delete(name) }
    setAttribute(name: string, value: string) { this.attributes[name] = value }
    appendChild(child: FakeElement) { this.children.push(child); return child }
    addEventListener(name: string, listener: (event: unknown) => void) { this.listeners[name] = listener }
    getBoundingClientRect() { return this.rect }
    focus() { (globalThis as { document: { activeElement: unknown } }).document.activeElement = this }
    fire(name: string, event: object = {}) { this.listeners[name]({ stopPropagation() {}, ...event }) }
}

/** Installs a fake document and window for one test; `vi.unstubAllGlobals()` removes them. */
export function installFakeDom(width = 1000) {
    const body = new FakeElement()
    vi.stubGlobal('document', { body, activeElement: null, createElement: () => new FakeElement() })
    vi.stubGlobal('window', { innerWidth: width, addEventListener() {}, removeEventListener() {} })
    return body
}
