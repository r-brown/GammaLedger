// Labelled form fields for the share windows.

import { el } from '../position-detail/dom'
import { button } from './share-dialog'

export function checkbox(label: string, checked: boolean): { root: HTMLElement; input: HTMLInputElement } {
    const root = el('label', 'share-field share-field--check')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = checked
    root.append(input, label)
    return { root, input }
}

export function labelled<T extends HTMLElement>(label: string, input: T): { root: HTMLElement; input: T; name: HTMLElement } {
    const root = el('label', 'share-field')
    const name = el('span', 'share-field__label')
    name.textContent = label
    input.classList.add('form-control')
    root.append(name, input)
    return { root, input, name }
}

export function textArea(maxLength: number, placeholder = ''): HTMLTextAreaElement {
    const input = document.createElement('textarea')
    input.rows = 4
    input.maxLength = maxLength
    input.placeholder = placeholder
    return input
}

/** Copies a private note into a field, where it can be edited. Null without a note. */
export function useNoteButton(note: string, input: HTMLTextAreaElement): HTMLButtonElement | null {
    if (!note.trim()) return null
    return button('Use my note', () => {
        input.value = note.trim().slice(0, input.maxLength)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.focus()
    }, 'btn btn--sm btn--secondary share-field__note')
}
