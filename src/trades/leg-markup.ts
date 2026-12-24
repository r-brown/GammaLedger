// One leg in the trade form: the line that sums it up, and the entry row that the line opens.

const group = (id: string, field: string, label: string, control: string, extra = '') => `
    <div class="form-group"${extra}>
        <label class="form-label" for="leg-${id}-${field}">${label}</label>
        ${control}
    </div>`

const input = (id: string, field: string, attributes: string) =>
    `<input id="leg-${id}-${field}" class="form-control" name="leg-${id}-${field}" data-leg-field="${field}" ${attributes}>`

const toggle = (label: string, parts: [value: string, name: string][]) => `
    <div class="form-group" role="group" aria-label="${label}">
        <span class="form-label" aria-hidden="true">${label}</span>
        <div class="leg-toggle">${parts.map(([value, name]) => `<button type="button" data-order-part="${value}" aria-pressed="false">${name}</button>`).join('')}</div>
    </div>`

const CHEVRON = '<svg class="trade-leg__chevron" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2l4 4-4 4"/></svg>'

/** `id` must already be safe to put into HTML. */
export function legRowMarkup(id: string): string {
    return `
        <button type="button" class="trade-leg__line" aria-expanded="false" aria-controls="leg-${id}-editor">
            ${CHEVRON}
            <span class="trade-leg__number"><span class="sr-only">Leg </span><span data-leg-number></span></span>
            <span class="trade-leg__action" data-leg-line="action"></span>
            <span class="trade-leg__contract" data-leg-line="contract"></span>
            <span class="trade-leg__price" data-leg-line="price"></span>
            <span class="trade-leg__date" data-leg-line="date"></span>
            <span class="trade-leg__cash" data-leg-line="cash"></span>
        </button>
        <div class="trade-leg__editor" id="leg-${id}-editor" hidden>
            <div class="trade-leg__row">
                <input type="hidden" name="leg-${id}-orderType" data-leg-field="orderType" value="BTO">
                ${toggle('Side', [['B', 'Buy'], ['S', 'Sell']])}
                ${toggle('Effect', [['TO', 'Open'], ['TC', 'Close']])}
                ${group(id, 'executionDate', 'Trade date', input(id, 'executionDate', 'type="date"'))}
                ${group(id, 'quantity', 'Qty', input(id, 'quantity', 'type="number" min="0" step="1" aria-label="Quantity"'))}
                ${group(id, 'type', 'Type', `<select id="leg-${id}-type" class="form-control" name="leg-${id}-type" data-leg-field="type">
                    <option value="CALL">Call</option>
                    <option value="PUT">Put</option>
                    <option value="STOCK">Stock</option>
                    <option value="CASH">Cash</option>
                </select>`)}
                ${group(id, 'strike', 'Strike', input(id, 'strike', 'type="number" step="0.01"'), ' data-leg-group="strike-group"')}
                ${group(id, 'expirationDate', 'Expiration', input(id, 'expirationDate', 'type="date"'), ' data-leg-group="expiration-group"')}
                <div class="form-group">
                    <label class="form-label" for="leg-${id}-premium" data-leg-label="premium">Premium / share</label>
                    ${input(id, 'premium', 'type="number" step="0.000001" min="0"')}
                </div>
                ${group(id, 'fees', 'Fees', input(id, 'fees', 'type="number" step="0.0000001"'))}
                ${group(id, 'underlyingPrice', 'Stock price', input(id, 'underlyingPrice', 'type="number" step="0.0000001" min="0" title="Price of the stock when the leg was traded"'))}
            </div>
            <div class="trade-leg__multiplier is-hidden" data-leg-group="multiplier">
                <label class="form-label" for="leg-${id}-multiplier">Multiplier</label>
                ${input(id, 'multiplier', 'type="number" step="1" min="1" title="Shares per contract: 100 for standard options, 1 for stock"')}
            </div>
            <div class="trade-leg__actions">
                <button type="button" class="btn btn--sm btn--secondary trade-leg__close" title="Create a closing leg with pre-filled data">Close leg</button>
                <button type="button" class="btn btn--sm btn--secondary trade-leg__copy">Copy</button>
                <button type="button" class="btn btn--sm btn--secondary trade-leg__remove">Remove</button>
                <button type="button" class="link-button trade-leg__multiplier-toggle" title="Only for contracts that are not 100 shares">Override multiplier</button>
                <button type="button" class="btn btn--sm btn--secondary trade-leg__done">Done</button>
            </div>
        </div>
    `;
}
