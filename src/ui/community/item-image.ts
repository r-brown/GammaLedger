// Draws an item as an image, as high as its content needs.

import { drawFittedText, drawRoundedRect, setCanvasFont, wrapText } from '@utils/canvas'
import type { SharedItem } from '../../community/shared-item'
import { NOTICE, shortenSteps, wordingOf, type WordedFact } from '../../community/wording'

const WIDTH = 1080, PADDING = 64, INNER = WIDTH - PADDING * 2, SCALE = 2
/** More would make an image nobody can read in a chat. */
export const MAX_IMAGE_STEPS = 14

const COLOR = { text: '#f8fbff', soft: 'rgba(255, 255, 255, 0.72)', accent: '#4fc3f7', gain: '#6ee7b7', loss: '#fca5a5' }

interface Block { height: number; draw(y: number): void }

export function createItemCanvas(item: SharedItem): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas rendering is unavailable.')
    const { title, subtitle, steps, facts, said } = wordingOf(item)

    const line = (text: string, size: number, weight: number, color: string, height: number, x = PADDING): Block => ({
        height,
        draw: y => drawFittedText(context, text, x, y + size, WIDTH - PADDING - x, { weight, size, minSize: 20, color })
    })
    const space = (height: number): Block => ({ height, draw: () => {} })
    const fact = ({ label, value, tone }: WordedFact): Block[] => {
        const color = tone ? COLOR[tone] : COLOR.text
        setCanvasFont(context, 800, 34)
        return [line(label, 24, 600, COLOR.soft, 34), ...wrapText(context, value, INNER).map(text => line(text, 34, 800, color, 46)), space(14)]
    }
    const words = ({ label, text }: { label: string; text: string }): Block[] => {
        setCanvasFont(context, 500, 28)
        return [line(label, 24, 600, COLOR.soft, 38), ...wrapText(context, text, INNER).map(part => line(part, 28, 500, COLOR.text, 40))]
    }

    const blocks = [
        line(title, 48, 800, COLOR.text, 66),
        line(subtitle, 28, 600, COLOR.soft, 60),
        ...shortenSteps(steps, MAX_IMAGE_STEPS).flatMap(({ heading, lines }) => [
            line(heading, 26, 700, COLOR.accent, 40),
            ...lines.map(text => line(text, 30, 600, COLOR.text, 42, PADDING + 24)),
            space(14)
        ]),
        space(10),
        ...facts.flatMap(fact),
        ...(said ? [space(6), ...words(said)] : []),
        space(30),
        line(NOTICE, 22, 600, COLOR.soft, 30)
    ]
    const height = blocks.reduce((sum, block) => sum + block.height, PADDING * 2)

    // Setting the size clears the canvas and its settings, so everything is drawn after it.
    canvas.width = WIDTH * SCALE
    canvas.height = height * SCALE
    context.scale(SCALE, SCALE)
    context.textBaseline = 'alphabetic'
    context.fillStyle = '#07101f'
    context.fillRect(0, 0, WIDTH, height)
    drawRoundedRect(context, 20, 20, WIDTH - 40, height - 40, 24)
    context.strokeStyle = 'rgba(79, 195, 247, 0.35)'
    context.lineWidth = 2
    context.stroke()
    let y = PADDING
    for (const block of blocks) {
        block.draw(y)
        y += block.height
    }
    return canvas
}
