// The fields of one leg in the trade form: what was traded on the first line, the details on the second.

/** `id` must already be safe to put into HTML. */
export function legRowMarkup(id: string): string {
    return `
        <div class="trade-leg__header">
            <span class="trade-leg__title" data-leg-label></span>
            <div class="trade-leg__actions">
                <button type="button" class="btn btn--sm btn--secondary trade-leg__close" title="Create a closing leg with pre-filled data">Close Leg</button>
                <button type="button" class="btn btn--sm btn--secondary trade-leg__remove">Remove</button>
            </div>
        </div>
        <div class="trade-leg__row">
            <div class="form-group">
                <label class="form-label" for="leg-${id}-orderType">Action</label>
                <select id="leg-${id}-orderType" class="form-control" name="leg-${id}-orderType" data-leg-field="orderType">
                    <option value="BTO">Buy to open</option>
                    <option value="STO">Sell to open</option>
                    <option value="BTC">Buy to close</option>
                    <option value="STC">Sell to close</option>
                </select>
            </div>
            <div class="form-group trade-leg__quantity">
                <label class="form-label" for="leg-${id}-quantity">Quantity</label>
                <input id="leg-${id}-quantity" type="number" class="form-control" name="leg-${id}-quantity" data-leg-field="quantity" min="0" step="1">
            </div>
            <div class="form-group">
                <label class="form-label" for="leg-${id}-type">Instrument</label>
                <select id="leg-${id}-type" class="form-control" name="leg-${id}-type" data-leg-field="type">
                    <option value="CALL">Call</option>
                    <option value="PUT">Put</option>
                    <option value="STOCK">Stock</option>
                    <option value="CASH">Cash Settlement</option>
                </select>
            </div>
            <div class="form-group" data-leg-group="strike-group">
                <label class="form-label" for="leg-${id}-strike">Strike</label>
                <input id="leg-${id}-strike" type="number" class="form-control" name="leg-${id}-strike" data-leg-field="strike" step="0.01">
            </div>
            <div class="form-group" data-leg-group="expiration-group">
                <label class="form-label" for="leg-${id}-expirationDate">Expiration</label>
                <input id="leg-${id}-expirationDate" type="date" class="form-control" name="leg-${id}-expirationDate" data-leg-field="expirationDate">
            </div>
            <div class="form-group">
                <label class="form-label" for="leg-${id}-premium" data-leg-label="premium">Premium / share</label>
                <input id="leg-${id}-premium" type="number" class="form-control" name="leg-${id}-premium" data-leg-field="premium" step="0.000001" min="0">
            </div>
        </div>
        <div class="trade-leg__row trade-leg__row--details">
            <div class="form-group">
                <label class="form-label" for="leg-${id}-executionDate">Trade date</label>
                <input id="leg-${id}-executionDate" type="date" class="form-control" name="leg-${id}-executionDate" data-leg-field="executionDate">
            </div>
            <div class="form-group">
                <label class="form-label" for="leg-${id}-fees">Fees</label>
                <input id="leg-${id}-fees" type="number" class="form-control" name="leg-${id}-fees" data-leg-field="fees" step="0.0000001">
            </div>
            <div class="form-group">
                <label class="form-label" for="leg-${id}-underlyingPrice">Stock price at trade</label>
                <input id="leg-${id}-underlyingPrice" type="number" class="form-control" name="leg-${id}-underlyingPrice" data-leg-field="underlyingPrice" step="0.0000001" min="0">
            </div>
            <div class="form-group is-hidden" data-leg-group="multiplier">
                <label class="form-label" for="leg-${id}-multiplier">Multiplier</label>
                <input id="leg-${id}-multiplier" type="number" class="form-control" name="leg-${id}-multiplier" data-leg-field="multiplier" step="1" min="1" title="Shares per contract: 100 for standard options, 1 for stock">
            </div>
            <button type="button" class="link-button trade-leg__multiplier-toggle" title="Only for contracts that are not 100 shares">Override multiplier</button>
        </div>
    `;
}
