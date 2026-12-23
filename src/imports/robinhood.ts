// Reading a Robinhood CSV file.

import type { ImportContext, ImportLogEntry, ImportTransaction, OrderType, ToastVariant } from '@types-gl'
import { splitCsvRows } from '@utils/import-csv'

interface RobinhoodContext {
    importRobinhoodCsvFile(file: File, context?: ImportContext): Promise<void>
    parseCsvRow(line: string): string[]
    parseRobinhoodTransaction(row: RobinhoodRow): ImportTransaction | null
    parseRobinhoodOptionTransaction(data: RobinhoodOptionRow): ImportTransaction | null
    parseRobinhoodStockTransaction(data: RobinhoodRow): ImportTransaction
    parseRobinhoodAssignedStockTransaction(row: RobinhoodRow): ImportTransaction
    parseRobinhoodAssignmentClosingLeg(row: RobinhoodRow): ImportTransaction | null
    mapRobinhoodTransCode(transCode: unknown): OrderType | null
    mapOrderTypeToActionSide(orderType: unknown): { action: string; side: string }
    normalizeRobinhoodDate(value: unknown): string
    parseRobinhoodNumber(value: unknown): number
    calculateRobinhoodFees(quantity: number, premium: number, total: number): number
    appendImportLog(entry: Partial<ImportLogEntry>): void
    showNotification(message: string, type?: ToastVariant): void
    hideLoadingIndicator(): void
}

/** One CSV row, as text. */
export interface RobinhoodRow {
    activityDate: string
    processDate: string
    description: string
    transCode: string
    instrument: string
    quantity: string
    price: string
    amount: string
    rowIndex: number
}

/** An option row with its description split up. */
export interface RobinhoodOptionRow extends Omit<RobinhoodRow, 'description'> {
    ticker: string
    expirationRaw: string
    optionType: string
    strikeRaw: string
}

export function handleRobinhoodCsvFileSelection(this: RobinhoodContext, event: Event) {
    const input = event?.target as HTMLInputElement | null;
    if (!input || !input.files || input.files.length === 0) {
        return;
    }

    const [file] = input.files;
    input.value = '';

    if (!file) {
        return;
    }

    this.importRobinhoodCsvFile(file, { fileName: file.name || 'Robinhood CSV import' })
        .catch((error: unknown) => {
            console.error('Robinhood CSV import error:', error);
            const message = error instanceof Error ? error.message : 'Unknown error';
            this.showNotification(`Failed to import Robinhood CSV: ${message}`, 'error');
            this.appendImportLog({
                type: 'error',
                message: `Failed to import ${file.name || 'Robinhood CSV file'}: ${message}`,
                timestamp: new Date()
            });
        })
        .finally(() => {
            this.hideLoadingIndicator();
        });
}

export function parseRobinhoodCsv(this: RobinhoodContext, raw: string) {
    if (typeof raw !== 'string') {
        throw new Error('Robinhood CSV payload is invalid.');
    }

    const lines = raw.split(/\r?\n/);
    if (lines.length < 2) {
        throw new Error('Invalid Robinhood CSV: no data rows found.');
    }

    const headerLine = lines[0];
    const headers = this.parseCsvRow(headerLine);
    const headerMap: Record<string, number> = {};
    headers.forEach((header, index) => {
        headerMap[header.trim()] = index;
    });

    const requiredHeaders = ['Activity Date', 'Process Date', 'Description', 'Trans Code', 'Quantity', 'Price', 'Amount'];
    const missingHeaders = requiredHeaders.filter((h) => headerMap[h] === undefined);
    if (missingHeaders.length > 0) {
        throw new Error(`Invalid Robinhood CSV: missing headers: ${missingHeaders.join(', ')}`);
    }

    const transactions: ImportTransaction[] = [];
    for (const { text, line } of splitCsvRows(lines, 1, headers.length)) {
        const values = this.parseCsvRow(text);
        const activityDate = values[headerMap['Activity Date']] || '';
        const processDate = values[headerMap['Process Date']] || '';
        const description = values[headerMap['Description']] || '';
        const transCode = values[headerMap['Trans Code']] || '';
        const instrument = values[headerMap['Instrument']] || '';
        const quantityRaw = values[headerMap['Quantity']] || '';
        const priceRaw = values[headerMap['Price']] || '';
        const amountRaw = values[headerMap['Amount']] || '';

        if (!activityDate || !transCode) {
            continue;
        }

        const transaction = this.parseRobinhoodTransaction({
            activityDate,
            processDate,
            description,
            transCode,
            instrument,
            quantity: quantityRaw,
            price: priceRaw,
            amount: amountRaw,
            rowIndex: line
        });

        if (transaction) {
            transactions.push(transaction);
        }
    }

    return { transactions };
}

export function parseRobinhoodTransaction(this: RobinhoodContext, row: RobinhoodRow): ImportTransaction | null {
    const { activityDate, processDate, description, transCode, instrument, quantity, price, amount, rowIndex } = row;

    const normalizedTransCode = transCode.toString().trim().toUpperCase();

    // OASGN rows record which option was assigned — parse them into an
    // implicit closing leg (BTC) so the original
    // short-option trade is marked as closed.
    if (normalizedTransCode === 'OASGN') {
        return this.parseRobinhoodAssignmentClosingLeg(row);
    }

    // Handle stock purchase from assignment (Buy with CUSIP in description)
    if ((normalizedTransCode === 'BUY' || normalizedTransCode === 'SELL') && description.includes('CUSIP:')) {
        return this.parseRobinhoodAssignedStockTransaction({ ...row, processDate });
    }

    const optionMatch = description.match(/^([A-Z]+)\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+(Put|Call)\s+\$?([\d,.]+)$/i);

    if (optionMatch) {
        return this.parseRobinhoodOptionTransaction({
            activityDate,
            processDate,
            transCode: normalizedTransCode,
            instrument,
            ticker: optionMatch[1],
            expirationRaw: optionMatch[2],
            optionType: optionMatch[3],
            strikeRaw: optionMatch[4],
            quantity,
            price,
            amount,
            rowIndex
        });
    }

    if (normalizedTransCode === 'BUY' || normalizedTransCode === 'SELL') {
        return this.parseRobinhoodStockTransaction({
            activityDate,
            processDate,
            transCode: normalizedTransCode,
            instrument,
            description,
            quantity,
            price,
            amount,
            rowIndex
        });
    }

    return null;
}

export function parseRobinhoodOptionTransaction(this: RobinhoodContext, data: RobinhoodOptionRow): ImportTransaction | null {
    const {
        activityDate,
        processDate,
        transCode,
        instrument,
        ticker,
        expirationRaw,
        optionType,
        strikeRaw,
        quantity,
        price,
        amount,
        rowIndex
    } = data;

    const orderType = this.mapRobinhoodTransCode(transCode);
    if (!orderType) {
        return null;
    }

    // Use Process Date as entry; Description-derived expiration for options
    const tradeDateIso = this.normalizeRobinhoodDate(processDate) || this.normalizeRobinhoodDate(activityDate) || '';
    const expirationIso = this.normalizeRobinhoodDate(expirationRaw) || '';

    const strike = this.parseRobinhoodNumber(strikeRaw);
    const qty = Math.abs(this.parseRobinhoodNumber(quantity) || 0);
    const premium = Math.abs(this.parseRobinhoodNumber(price) || 0);
    const total = this.parseRobinhoodNumber(amount) || 0;

    const fees = this.calculateRobinhoodFees(qty, premium, total);

    const tickerSymbol = (ticker || instrument || '').toUpperCase();
    const actionSide = this.mapOrderTypeToActionSide(orderType);

    // Determine if this is a buy or sell based on orderType
    const isBuyOrder = orderType === 'BTO' || orderType === 'BTC';
    const tag = isBuyOrder ? 'BUYOPT' : 'SELLOPT';

    const timeKey = tradeDateIso.replace(/-/g, '');
    const groupKey = [timeKey, tickerSymbol, actionSide.side, 'OPTION', expirationIso].filter(Boolean).join('|');
    const externalId = `RH-${tradeDateIso}-${tickerSymbol}-${optionType.toUpperCase()}-${strike}-${orderType}-${rowIndex}`;

    return {
        externalId,
        groupKey,
        tag,
        orderType,
        tradeDate: tradeDateIso,
        tradeTimeKey: timeKey,
        ticker: tickerSymbol,
        underlying: tickerSymbol,
        optionType: optionType.toUpperCase(),
        strike,
        expiration: expirationIso,
        multiplier: 100,
        quantity: qty,
        price: premium,
        total,
        fees,
        category: 'OPTION',
        securityId: null,
        memo: '',
        currency: 'USD'
    };
}

export function parseRobinhoodStockTransaction(this: RobinhoodContext, data: RobinhoodRow): ImportTransaction {
    const {
        activityDate,
        processDate,
        transCode,
        instrument,
        description,
        quantity,
        price,
        amount,
        rowIndex
    } = data;

    const orderType = transCode === 'BUY' ? 'BTO' : 'STC';
    // Use Process Date as entry date (string-safe, no timezone shift)
    const tradeDateIso = this.normalizeRobinhoodDate(processDate) || this.normalizeRobinhoodDate(activityDate) || '';

    const qty = Math.abs(this.parseRobinhoodNumber(quantity) || 0);
    const unitPrice = Math.abs(this.parseRobinhoodNumber(price) || 0);
    const total = this.parseRobinhoodNumber(amount) || 0;

    const fees = Math.abs(Math.abs(total) - (qty * unitPrice));
    const tickerSymbol = (instrument || '').toUpperCase();

    const actionSide = this.mapOrderTypeToActionSide(orderType);
    const timeKey = tradeDateIso.replace(/-/g, '');
    const groupKey = [timeKey, tickerSymbol, actionSide.side, 'STOCK'].filter(Boolean).join('|');
    const externalId = `RH-${tradeDateIso}-${tickerSymbol}-STOCK-${orderType}-${rowIndex}`;

    return {
        externalId,
        groupKey,
        tag: transCode === 'BUY' ? 'BUYSTOCK' : 'SELLSTOCK',
        orderType,
        tradeDate: tradeDateIso,
        tradeTimeKey: timeKey,
        ticker: tickerSymbol,
        underlying: tickerSymbol,
        optionType: '',
        strike: unitPrice || null,
        expiration: '',
        multiplier: 1,
        quantity: qty,
        price: unitPrice,
        total,
        fees: fees > 0.01 ? fees : 0,
        category: 'STOCK',
        securityId: null,
        memo: '',
        currency: 'USD'
    };
}

export function parseRobinhoodAssignedStockTransaction(this: RobinhoodContext, row: RobinhoodRow): ImportTransaction {
    const { activityDate, processDate, description, instrument, quantity, price, amount, transCode, rowIndex } = row;

    // Extract number of contracts from description like "2 CRWV Options Assigned".
    // Bounds: ≤10 digits (contract qty), ≤20 letters (ticker), ≤10 whitespace chars each.
    const contractMatch = description.match(/(\d{1,10})\s{1,10}([A-Z]{1,20})\s{1,10}Options?\s{1,10}Assigned/i);
    const tickerSymbol = (instrument || (contractMatch ? contractMatch[2] : '')).toUpperCase();

    // Use Process Date as entry date (string-safe, no timezone shift)
    const tradeDateIso = this.normalizeRobinhoodDate(processDate) || this.normalizeRobinhoodDate(activityDate) || '';

    const qty = Math.abs(this.parseRobinhoodNumber(quantity) || 0);
    const unitPrice = Math.abs(this.parseRobinhoodNumber(price) || 0);
    const total = this.parseRobinhoodNumber(amount) || 0;

    // A put assignment delivers shares; a sale is a market sale unless its row names the assignment.
    const isSale = transCode.toString().trim().toUpperCase() === 'SELL';
    const isAssignment = !isSale || Boolean(contractMatch);
    const orderType = isSale ? 'STC' : 'BTO';
    const timeKey = tradeDateIso.replace(/-/g, '');
    const groupKey = [timeKey, tickerSymbol, isSale ? 'CLOSE' : 'OPEN', 'STOCK'].filter(Boolean).join('|');
    const externalId = `RH-${tradeDateIso}-${tickerSymbol}-STOCK-ASSIGNED-${rowIndex}`;

    return {
        externalId,
        groupKey,
        tag: isSale ? 'SELLSTOCK' : 'BUYSTOCK',
        orderType,
        tradeDate: tradeDateIso,
        tradeTimeKey: timeKey,
        ticker: tickerSymbol,
        underlying: tickerSymbol,
        optionType: '',
        strike: unitPrice || null,
        expiration: '',
        multiplier: 1,
        quantity: qty,
        price: unitPrice,
        total,
        fees: 0,
        category: 'STOCK',
        securityId: null,
        memo: isSale ? '' : 'Shares from put assignment',
        currency: 'USD',
        ...(isAssignment ? { isAssignment: true } : {})
    };
}

export function parseRobinhoodAssignmentClosingLeg(this: RobinhoodContext, row: RobinhoodRow): ImportTransaction | null {
    const { activityDate, processDate, description, instrument, quantity, rowIndex } = row;

    // Reuse the standard option-description regex:
    // "TICKER MM/DD/YYYY Put|Call $STRIKE"
    const optionMatch = (description || '').match(
        /^([A-Z]+)\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+(Put|Call)\s+\$?([\d,.]+)$/i
    );
    if (!optionMatch) {
        return null;
    }

    const ticker = (optionMatch[1] || instrument || '').toUpperCase();
    const expirationRaw = optionMatch[2];
    const optionType = optionMatch[3].toUpperCase();
    const strike = this.parseRobinhoodNumber(optionMatch[4]);

    const tradeDateIso = this.normalizeRobinhoodDate(processDate) || this.normalizeRobinhoodDate(activityDate) || '';
    const expirationIso = this.normalizeRobinhoodDate(expirationRaw) || '';
    const qty = Math.abs(this.parseRobinhoodNumber(quantity) || 0) || 1;

    // Only short options are assigned, so the contract is bought back at $0.
    const orderType = 'BTC';
    const tag = 'BUYOPT';

    const timeKey = tradeDateIso.replace(/-/g, '');
    const actionSide = this.mapOrderTypeToActionSide(orderType);
    const groupKey = [timeKey, ticker, actionSide.side, 'OPTION', expirationIso].filter(Boolean).join('|');
    const externalId = `RH-${tradeDateIso}-${ticker}-${optionType}-${strike}-OASGN-${rowIndex}`;

    return {
        externalId,
        groupKey,
        tag,
        orderType,
        tradeDate: tradeDateIso,
        tradeTimeKey: timeKey,
        ticker,
        underlying: ticker,
        optionType,
        strike,
        expiration: expirationIso,
        multiplier: 100,
        quantity: qty,
        price: 0,       // assignment has no premium
        total: 0,
        fees: 0,
        category: 'OPTION',
        securityId: null,
        memo: `Assigned (${optionType.toLowerCase()})`,
        currency: 'USD',
        isAssignment: true
    };
}

export function mapRobinhoodTransCode(transCode: unknown) {
    const normalized = (transCode || '').toString().trim().toUpperCase();
    switch (normalized) {
        case 'BTO':
            return 'BTO';
        case 'BTC':
            return 'BTC';
        case 'STO':
            return 'STO';
        case 'STC':
            return 'STC';
        case 'BUY':
            return 'BTO';
        case 'SELL':
            return 'STC';
        default:
            return null;
    }
}

/** YYYY-MM-DD, or '' for a day that does not exist. */
function isoDay(year: number, month: number, day: number): string {
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : '';
}

/** The calendar day written in a file as YYYY-MM-DD, whatever the user's time zone; '' if it is none. */
export function normalizeRobinhoodDate(value: unknown) {
    const text = String(value ?? '').trim();
    if (!text) {
        return '';
    }

    const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    if (mdy) {
        return isoDay(Number(mdy[3]), Number(mdy[1]), Number(mdy[2]));
    }
    const ymd = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/.exec(text);
    if (ymd) {
        return isoDay(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
    }

    const parsed = new Date(text);
    return isNaN(parsed.getTime()) ? '' : isoDay(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
}

export function parseRobinhoodNumber(value: unknown) {
    if (value === null || value === undefined || value === '') {
        return 0;
    }

    const cleaned = value.toString()
        .replace(/[$,]/g, '')
        .replace(/\(([^)]{0,50})\)/, '-$1')   // ≤50 chars covers any realistic dollar amount
        .trim();

    const num = parseFloat(cleaned);
    return isNaN(num) ? 0 : num;
}

export function calculateRobinhoodFees(quantity: number, premium: number, total: number) {
    const expectedTotal = quantity * premium * 100;
    const actualTotal = Math.abs(total);
    const difference = Math.abs(actualTotal - expectedTotal);

    if (difference > 0.01 && difference < expectedTotal * 0.1) {
        return Math.round(difference * 100) / 100;
    }
    return 0;
}
