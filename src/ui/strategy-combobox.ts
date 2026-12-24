// The strategy field of the trade form: type to search, or open the list and pick.
// The <select id="strategy"> behind it stays the stored value and the source of the list.

const LIST_ID = 'strategy-options'

const selectOf = () => document.getElementById('strategy') as HTMLSelectElement | null
const inputOf = () => document.getElementById('strategy-search') as HTMLInputElement | null

/** Shows the chosen strategy in the field; needed after the select was set by code. */
export function showStrategyName(): void {
    const input = inputOf()
    if (input) input.value = selectOf()?.value ?? ''
}

function buildOption(value: string, index: number, isChosen: boolean): HTMLElement {
    const option = document.createElement('div')
    option.id = `${LIST_ID}-${index}`
    option.className = 'combobox__option'
    option.setAttribute('role', 'option')
    option.setAttribute('aria-selected', String(isChosen))
    option.dataset.value = value
    option.textContent = value
    return option
}

/** The strategies whose name contains every typed word, in their groups. */
function buildGroups(select: HTMLSelectElement, typed: string): HTMLElement[] {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
    let index = 0
    return Array.from(select.querySelectorAll('optgroup')).flatMap(source => {
        // The last used ones are in their own group too: a search lists each strategy once.
        if (source.hidden || (words.length && source.id === 'strategy-last-used' )) return []
        const names = Array.from(source.querySelectorAll('option'), option => option.value)
            .filter(name => words.every(word => name.toLowerCase().includes(word)))
        if (!names.length) return []
        const group = document.createElement('div')
        group.setAttribute('role', 'group')
        group.setAttribute('aria-label', source.label)
        const heading = document.createElement('div')
        heading.className = 'combobox__group'
        heading.setAttribute('aria-hidden', 'true')
        heading.textContent = source.label
        group.append(heading, ...names.map(name => buildOption(name, index++, name === select.value)))
        return [group]
    })
}

export function setupStrategyCombobox(): void {
    const select = selectOf()
    const input = inputOf()
    const list = document.getElementById(LIST_ID)
    if (!select || !input || !list) return

    const options = () => Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'))
    const activate = (option: HTMLElement | undefined) => {
        list.querySelector('.is-active')?.classList.remove('is-active')
        option?.classList.add('is-active')
        if (option) input.setAttribute('aria-activedescendant', option.id)
        else input.removeAttribute('aria-activedescendant')
        option?.scrollIntoView?.({ block: 'nearest' })
    }
    const close = () => {
        list.hidden = true
        input.setAttribute('aria-expanded', 'false')
        activate(undefined)
    }
    const open = (typed: string) => {
        const groups = buildGroups(select, typed)
        list.replaceChildren(...groups)
        if (!groups.length) {
            const none = document.createElement('div')
            none.className = 'combobox__none'
            none.textContent = 'No strategy with this name'
            list.append(none)
        }
        list.hidden = false
        input.setAttribute('aria-expanded', 'true')
        activate(typed ? options()[0] : options().find(option => option.getAttribute('aria-selected') === 'true'))
    }
    const pick = (value: string) => {
        const isNew = select.value !== value
        select.value = value
        input.value = value
        close()
        if (isNew) select.dispatchEvent(new Event('change', { bubbles: true }))
    }
    const move = (step: number) => {
        const all = options()
        if (!all.length) return
        const now = all.findIndex(option => option.classList.contains('is-active'))
        activate(all[now < 0 ? (step > 0 ? 0 : all.length - 1) : (now + step + all.length) % all.length])
    }

    select.addEventListener('change', showStrategyName)
    input.addEventListener('focus', () => input.select())
    input.addEventListener('click', () => { if (list.hidden) open('') })
    input.addEventListener('input', () => open(input.value.trim()))
    input.addEventListener('blur', () => {
        close()
        showStrategyName()
    })
    // Keeps the focus in the field, so that the click arrives before the list closes.
    list.addEventListener('pointerdown', event => event.preventDefault())
    list.addEventListener('mousedown', event => event.preventDefault())
    list.addEventListener('click', event => {
        const value = (event.target as Element).closest<HTMLElement>('[role="option"]')?.dataset.value
        if (value) pick(value)
    })
    input.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (list.hidden) open('')
            else move(event.key === 'ArrowDown' ? 1 : -1)
        } else if (!list.hidden && event.key === 'Enter') {
            // Enter picks; it must not save the trade.
            event.preventDefault()
            const value = list.querySelector<HTMLElement>('.is-active')?.dataset.value
            if (value) pick(value)
        } else if (!list.hidden && event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close()
            showStrategyName()
        }
    })
}
