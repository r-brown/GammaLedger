// Turns an item into a Discord message. Nothing a person typed can format it or mention anybody.

import type { SharedItem } from './shared-item'
import { fitsLink, ideaLink } from './idea-link'
import { NOTICE, shortenSteps, wordingOf, type WordedStep, type Wording } from './wording'

export const MESSAGE_LIMIT = 2000

export interface DiscordMessage {
    text: string
    /** Steps in the middle of the trade that did not fit. */
    stepsLeftOut: number
    /** The link had no room for the thesis; the message itself still has it. */
    linkWithoutThesis: boolean
}

/** A plain web address, up to the first character that could format or mention something. */
const WEB_ADDRESS = /(https?:\/\/[^\s\\*~`|[\]()<>@]+)/

/** The invisible space after @ keeps @everyone and names from becoming mentions. Web addresses stay as they are. */
export function escapeDiscord(text: string): string {
    return text.split(WEB_ADDRESS).map((part, index) => index % 2 ? part
        : part.replace(/[\\*_~`|[\]()<>#]/g, '\\$&').replace(/@/g, '@\u200b')).join('')
}

/** Text in lines of its own, where a dash or a number would start a list. */
export const escapeLines = (text: string): string => escapeDiscord(text)
    .replace(/^(\s*)([-+])/gm, '$1\\$2')
    .replace(/^(\s*\d+)\./gm, '$1\\.')

const stepLines = ({ heading, lines }: WordedStep): string[] => [`__${escapeDiscord(heading)}__`, ...lines.map(escapeDiscord)]
const quote = (text: string): string => escapeLines(text).split('\n').map(line => `> ${line}`).join('\n')

function messageOf({ title, subtitle, facts, said }: Wording, steps: WordedStep[], link = ''): string {
    return [
        `**${escapeDiscord(title)}**\n${escapeDiscord(subtitle)}`,
        steps.flatMap(stepLines).join('\n'),
        facts.map(({ label, value }) => `${label}: **${escapeDiscord(value)}**`).join('\n'),
        said ? `**${said.label}**\n${quote(said.text)}` : '',
        [NOTICE, link && `Open in GammaLedger: ${link}`].filter(Boolean).join('\n')
    ].filter(Boolean).join('\n\n')
}

export function discordText(item: SharedItem): DiscordMessage {
    const wording = wordingOf(item)
    if (item.kind === 'idea') {
        if (!fitsLink(item.ticker)) return { text: messageOf(wording, []), stepsLeftOut: 0, linkWithoutThesis: false }
        const text = messageOf(wording, [], ideaLink(item))
        if (text.length <= MESSAGE_LIMIT) return { text, stepsLeftOut: 0, linkWithoutThesis: false }
        return { text: messageOf(wording, [], ideaLink({ ...item, thesis: undefined })), stepsLeftOut: 0, linkWithoutThesis: true }
    }
    const total = wording.steps.length
    let kept = total
    let text = messageOf(wording, wording.steps)
    while (text.length > MESSAGE_LIMIT && kept > 1) {
        kept -= 1
        text = messageOf(wording, shortenSteps(wording.steps, kept))
    }
    return { text, stepsLeftOut: total - kept, linkWithoutThesis: false }
}
