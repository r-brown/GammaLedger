// Small menus that open below a button. The browser closes them on Escape and on a click elsewhere.

const GAP = 4

/** Places an open menu below its button, or above it when there is no room below. */
export function placeMenu(menu: HTMLElement, button: HTMLElement): void {
    const anchor = button.getBoundingClientRect()
    const { width, height } = menu.getBoundingClientRect()
    const left = Math.min(anchor.right - width, window.innerWidth - width - GAP)
    const below = anchor.bottom + GAP
    menu.style.left = `${Math.max(GAP, left)}px`
    menu.style.top = `${below + height > window.innerHeight ? Math.max(GAP, anchor.top - height - GAP) : below}px`
}

/** Places a menu that is part of the page; its button names it in `popovertarget`. */
export function setupMenu(button: HTMLElement, menu: HTMLElement): void {
    menu.addEventListener('toggle', event => {
        const isOpen = event.newState === 'open'
        button.setAttribute('aria-expanded', String(isOpen))
        if (isOpen) placeMenu(menu, button)
    })
    menu.addEventListener('click', event => {
        if ((event.target as Element).closest('button')) menu.hidePopover()
    })
}
