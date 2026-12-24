// The "more" menu at the end of a table row, for actions that should not be hit by accident.
// It is built when it opens and removed when it closes: table rows come and go while scrolling.

import { placeMenu } from '../menu'

const DOTS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>'

export interface RowAction {
    label: string
    danger?: boolean
    run(): void
}

function openMenu(button: HTMLElement, actions: RowAction[]): void {
    const menu = document.createElement('div')
    menu.className = 'menu'
    menu.popover = 'auto'
    actions.forEach(action => {
        const item = document.createElement('button')
        item.type = 'button'
        item.className = action.danger ? 'menu__item menu__item--danger' : 'menu__item'
        item.textContent = action.label
        item.addEventListener('click', () => {
            menu.hidePopover()
            action.run()
        })
        menu.append(item)
    })
    // The menu does not move with the table, so it closes when the table moves.
    const close = () => menu.hidePopover()
    menu.addEventListener('toggle', event => {
        const isOpen = event.newState === 'open'
        button.setAttribute('aria-expanded', String(isOpen))
        if (isOpen) {
            window.addEventListener('scroll', close, { capture: true, once: true })
            return
        }
        window.removeEventListener('scroll', close, { capture: true })
        menu.remove()
    })
    document.body.append(menu)
    menu.showPopover({ source: button })
    placeMenu(menu, button)
    menu.querySelector('button')?.focus({ preventScroll: true })
}

export function createRowMenuButton(label: string, actions: RowAction[]): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'row-menu-btn'
    button.innerHTML = DOTS
    button.setAttribute('aria-label', label)
    button.setAttribute('aria-haspopup', 'true')
    button.setAttribute('aria-expanded', 'false')
    // Pressing the button of an open menu closes it; the click that follows must not open it again.
    let wasOpen = false
    button.addEventListener('pointerdown', () => { wasOpen = button.getAttribute('aria-expanded') === 'true' })
    button.addEventListener('click', event => {
        event.stopPropagation()
        if (!wasOpen) openMenu(button, actions)
        wasOpen = false
    })
    return button
}
