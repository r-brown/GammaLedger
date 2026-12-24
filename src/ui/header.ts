// The header: search, the file menu, and where the small tools go on a phone.

import { setupMenu } from './menu'

export function setupHeader(this: { toggleCommandPalette(): void }): void {
    const menuButton = document.getElementById('file-menu-btn')
    const menu = document.getElementById('file-menu')
    if (menuButton && menu) setupMenu(menuButton, menu)

    document.getElementById('command-palette-btn')?.addEventListener('click', () => this.toggleCommandPalette())
    const key = document.getElementById('command-palette-key')
    if (key && /mac|iphone|ipad/i.test(navigator.platform)) key.textContent = '⌘K'

    // Theme and share do not fit next to the title on a phone, so they move into the menu.
    const tools = document.getElementById('header-tools')
    const search = document.getElementById('command-palette-btn')
    if (!tools || !menu || !search || typeof window.matchMedia !== 'function') return
    const phone = window.matchMedia('(max-width: 768px)')
    const place = () => { if (phone.matches) menu.append(tools); else search.after(tools) }
    phone.addEventListener('change', place)
    place()
}
