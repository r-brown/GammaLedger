// Drawing helpers for the images the app makes.

export function drawRoundedRect(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number
): void {
    const safeRadius = Math.max(0, Math.min(radius, width / 2, height / 2));
    context.beginPath();
    context.moveTo(x + safeRadius, y);
    context.lineTo(x + width - safeRadius, y);
    context.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
    context.lineTo(x + width, y + height - safeRadius);
    context.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
    context.lineTo(x + safeRadius, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
    context.lineTo(x, y + safeRadius);
    context.quadraticCurveTo(x, y, x + safeRadius, y);
    context.closePath();
}

export function setCanvasFont(
    context: CanvasRenderingContext2D,
    weight: number,
    size: number,
    lineHeight = 1.2
): void {
    context.font = `${weight} ${size}px/${lineHeight} Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
}

export function drawFittedText(
    context: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    options: { weight: number; size: number; minSize?: number; color: string; align?: CanvasTextAlign }
): void {
    const minSize = options.minSize ?? 22;
    let size = options.size;
    setCanvasFont(context, options.weight, size);
    while (size > minSize && context.measureText(text).width > maxWidth) {
        size -= 2;
        setCanvasFont(context, options.weight, size);
    }
    context.fillStyle = options.color;
    context.textAlign = options.align || 'left';
    context.fillText(text, x, y);
}

/** Splits a text into lines no wider than `maxWidth`, in the font that is set. Too long words are cut. */
export function wrapText(context: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const fits = (line: string) => context.measureText(line).width <= maxWidth
    return text.split('\n').flatMap(paragraph => {
        const lines: string[] = []
        let line = ''
        for (const word of paragraph.split(' ')) {
            const longer = line ? `${line} ${word}` : word
            if (fits(longer)) { line = longer; continue }
            if (line) lines.push(line)
            line = ''
            for (const character of word) {
                if (line && !fits(line + character)) { lines.push(line); line = '' }
                line += character
            }
        }
        return [...lines, line]
    })
}
