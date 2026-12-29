// The share window: the choices, an exact preview, and the ways to take the item along.
// Nothing is sent from here.

import { DISCORD_INVITE_URL } from '@core/config'
import type { ToastVariant } from '@types-gl/common'
import { discordText, MESSAGE_LIMIT } from '../../community/discord-text'
import { createItemCanvas, MAX_IMAGE_STEPS } from '../../community/item-image'
import type { SharedItem } from '../../community/shared-item'
import { el } from '../position-detail/dom'

export interface ShareHost { showNotification(message: string, type?: ToastVariant): void }

export interface ShareDialogOptions {
    title: string
    fileName: string
    controls: HTMLElement[]
    /** The item as chosen now, or null while something is missing. */
    build(): SharedItem | null
    /** What is still missing. */
    missing(): string
    /** What the user should know about this item before sharing it. */
    warnings(item: SharedItem): string[]
}

export function button(label: string, onClick: () => void, className = 'btn btn--secondary'): HTMLButtonElement {
    const element = document.createElement('button')
    element.type = 'button'
    element.className = className
    element.textContent = label
    element.addEventListener('click', onClick)
    return element
}

export function paragraph(text: string, className = ''): HTMLElement {
    const element = el('p', className)
    element.textContent = text
    return element
}

/** An empty window with a heading. It removes itself when it closes. */
export function createDialog(title: string, className: string): { dialog: HTMLDialogElement; panel: HTMLElement } {
    const dialog = document.createElement('dialog')
    dialog.className = `community-dialog ${className}`
    const panel = el('div', 'community-dialog__panel')
    const header = el('div', 'community-dialog__header')
    const heading = el('h2', 'community-dialog__title')
    heading.id = `${className}-title`
    heading.textContent = title
    dialog.setAttribute('aria-labelledby', heading.id)
    const close = button('×', () => dialog.close(), 'community-dialog__close')
    close.setAttribute('aria-label', 'Close')
    header.append(heading, close)
    panel.append(header)
    dialog.append(panel)
    dialog.addEventListener('close', () => dialog.remove())
    // The shortcuts of the pages behind it must not react.
    dialog.addEventListener('keydown', event => event.stopPropagation())
    return { dialog, panel }
}

const canCopyImages = (): boolean => typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function'

const toPng = (canvas: HTMLCanvasElement): Promise<Blob> => new Promise((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The image is empty.')), 'image/png'))

function savePng(canvas: HTMLCanvasElement, fileName: string): void {
    const link = document.createElement('a')
    link.href = canvas.toDataURL('image/png')
    link.download = fileName
    link.click()
}

export function openShareDialog(host: ShareHost, options: ShareDialogOptions): void {
    const { dialog, panel } = createDialog(options.title, 'share-item')
    const preview = el('div', 'share-item__preview')
    preview.tabIndex = 0
    preview.setAttribute('role', 'group')
    preview.setAttribute('aria-label', 'Preview')
    const text = el('pre', 'share-item__text')
    const notes = el('div', 'share-item__notes')
    notes.setAttribute('role', 'status')
    let canvas: HTMLCanvasElement | null = null

    /** Runs one of the buttons and tells the user how it went. */
    const run = (action: () => void | Promise<void>, done: string, failed: string) => async () => {
        try {
            await action()
            host.showNotification(done, 'success')
            state.textContent = done
        } catch (error) {
            console.warn('Sharing failed:', error)
            host.showNotification(failed, 'error')
            state.textContent = failed
        }
    }
    // Messages of the app appear behind an open window, so the result is repeated here.
    const state = el('p', 'share-item__state')
    state.setAttribute('role', 'status')

    const copyText = button('Copy text', run(() => navigator.clipboard.writeText(text.textContent ?? ''),
        'Text copied. Paste it where you want to share it.', 'The browser did not allow copying. Select the text in the preview and copy it.'), 'btn btn--primary')
    const copyImage = button('Copy image', run(async () => {
        // The promise goes in as it is: Safari allows copying only directly after a click.
        if (canvas) await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(canvas) })])
    }, 'Image copied. Paste it where you want to share it.', 'The browser did not allow copying the image. Use Save PNG instead.'))
    const save = button('Save PNG', run(() => { if (canvas) savePng(canvas, options.fileName) }, 'Image saved.', 'The image could not be saved.'))
    const discord = document.createElement('a')
    discord.className = 'btn btn--secondary'
    discord.href = DISCORD_INVITE_URL
    discord.target = '_blank'
    discord.rel = 'noopener noreferrer'
    discord.textContent = 'Open Discord'

    const refresh = () => {
        const item = options.build()
        for (const control of [copyText, copyImage, save]) control.disabled = !item
        state.textContent = ''
        canvas = null
        preview.replaceChildren()
        if (!item) {
            preview.append(paragraph(options.missing()))
            notes.replaceChildren()
            return
        }
        const message = discordText(item)
        canvas = createItemCanvas(item)
        canvas.setAttribute('role', 'img')
        canvas.setAttribute('aria-label', 'The image. It says the same as the text below it.')
        text.textContent = message.text
        preview.append(canvas, paragraph('As text. Signs such as ** become formatting in Discord and similar apps:', 'share-item__label'), text)
        const cut = [
            message.stepsLeftOut ? `The text leaves out ${message.stepsLeftOut} steps in the middle to stay within ${MESSAGE_LIMIT.toLocaleString('en-US')} characters.` : '',
            item.kind !== 'idea' && item.steps.length > MAX_IMAGE_STEPS ? `The image leaves out ${item.steps.length - MAX_IMAGE_STEPS} steps in the middle.` : '',
            message.linkWithoutThesis ? `The link leaves out your thesis, so that the text stays within ${MESSAGE_LIMIT.toLocaleString('en-US')} characters. The text still has it.` : ''
        ].filter(Boolean)
        notes.replaceChildren(...[...options.warnings(item), ...cut].map(note => paragraph(note)))
    }

    const controls = el('div', 'share-item__controls')
    controls.append(...options.controls)
    controls.addEventListener('input', refresh)
    const columns = el('div', 'share-item__columns')
    columns.append(preview, controls)
    const actions = el('div', 'community-dialog__actions')
    actions.append(copyText, ...(canCopyImages() ? [copyImage] : []), save, discord)
    panel.append(columns, notes, paragraph('Nothing is sent. You choose where to paste it.', 'share-item__promise'))
    if (!canCopyImages()) panel.append(paragraph('This browser cannot copy images. Use Save PNG instead.'))
    panel.append(actions, state)

    refresh()
    document.body.append(dialog)
    dialog.showModal()
}
