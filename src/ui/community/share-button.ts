// The Share button of a detail panel.

/** The same icon as the button for the portfolio snapshot in the header. */
const ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4"/></svg>'

export function createShareButton(label: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'btn btn--sm btn--secondary share-button'
    button.innerHTML = ICON
    button.append('Share')
    button.setAttribute('aria-label', label)
    button.addEventListener('click', event => {
        event.stopPropagation()
        onClick()
    })
    return button
}
