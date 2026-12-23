// Reading an OFX file: its securities and transactions.

import type { ImportTransaction } from '@types-gl'
import { type parseOptionContractSymbol } from './position-keys'
import { type OfxElementNode, parseOfxXmlDocument } from './ofx-xml'

interface OfxContext {
    extractOfxSecurities(doc: OfxElementNode): Map<string, OfxSecurity>
    extractOfxTransactions(doc: OfxElementNode, securities: Map<string, OfxSecurity>): ImportTransaction[]
    parseOptionContractSymbol(symbol?: string): ReturnType<typeof parseOptionContractSymbol>
    parseOfxDate(value: unknown): Date | null
    mapOfxOrderType(tag: string, rawType: unknown): string
    mapOrderTypeToActionSide(orderType: unknown): { action: string; side: string }
    sanitizeExternalLegId(value: unknown): string
}

/** A security from the file's SECLIST. */
export interface OfxSecurity {
    id: string
    tag: string
    ticker: string
    name: string
    option: {
        underlying: string
        type: string
        strike: number | null
        expiration: string
        multiplier: number
    } | null
}

/** An amount as the OFX standard writes it: a point or a comma is the decimal sign. */
const parseOfxAmount = (text: string): number => Number(text.replace(',', '.')) || 0;

/** The costs of a trade that the OFX standard counts in its total. */
const OFX_COST_TAGS = ['COMMISSION', 'TAXES', 'FEES', 'LOAD'];

export function parseOfx(this: OfxContext, raw: string) {
    if (typeof raw !== 'string') {
        throw new Error('OFX payload is invalid.');
    }

    const startIndex = raw.indexOf('<OFX');
    if (startIndex === -1) {
        throw new Error('Invalid OFX file: missing OFX root.');
    }

    const xmlContent = raw.slice(startIndex).trim();
    const doc = parseOfxXmlDocument(xmlContent);

    const securities = this.extractOfxSecurities(doc);
    const transactions = this.extractOfxTransactions(doc, securities);

    return {
        securities,
        transactions
    };
}

export function extractOfxSecurities(this: OfxContext, doc: OfxElementNode) {
    const map = new Map<string, OfxSecurity>();
    const secList = doc.getElementsByTagName('SECLIST')[0];
    if (!secList) {
        return map;
    }

    const getText = (root: OfxElementNode | null, tag: string) => {
        if (!root) {
            return '';
        }
        const node = root.getElementsByTagName(tag)[0];
        return node ? (node.textContent ?? '').trim().replace(/[<>]/g, '') : '';
    };

    Array.from(secList.children).forEach((node) => {
        const tagName = node.tagName;
        const secInfo = node.getElementsByTagName('SECINFO')[0];
        if (!secInfo) {
            return;
        }

        const uniqueId = getText(secInfo, 'UNIQUEID');
        if (!uniqueId) {
            return;
        }

        const ticker = getText(secInfo, 'TICKER');
        const name = getText(secInfo, 'SECNAME');
        const info: OfxSecurity = {
            id: uniqueId,
            tag: tagName,
            ticker,
            name,
            option: null
        };

        if (tagName === 'OPTINFO') {
            const strikeRaw = getText(node, 'STRIKEPRICE');
            const multiplierRaw = getText(node, 'SHPERCTRCT');
            const expireRaw = getText(node, 'DTEXPIRE');
            const optTypeRaw = getText(node, 'OPTTYPE');

            const parsedSymbol = this.parseOptionContractSymbol(ticker || name);
            const expirationDate = this.parseOfxDate(expireRaw);

            info.option = {
                underlying: parsedSymbol?.underlying || (ticker ? ticker.split(' ')[0].trim() : ''),
                type: (optTypeRaw || parsedSymbol?.type || '').toUpperCase(),
                strike: strikeRaw ? parseOfxAmount(strikeRaw) : parsedSymbol?.strike ?? null,
                expiration: expirationDate ? expirationDate.toISOString().slice(0, 10) : parsedSymbol?.expiration || '',
                multiplier: multiplierRaw ? Number(multiplierRaw) : parsedSymbol?.multiplier ?? 100
            };
        }

        map.set(uniqueId, info);
    });

    return map;
}

export function parseOfxDate(value: unknown) {
    if (!value) {
        return null;
    }

    const digits = value.toString().replace(/[^0-9]/g, '');
    if (!digits) {
        return null;
    }

    if (digits.length === 6) {
        const yearTwo = Number(digits.slice(0, 2));
        if (!Number.isFinite(yearTwo)) {
            return null;
        }
        const year = yearTwo >= 70 ? 1900 + yearTwo : 2000 + yearTwo;
        const month = Number(digits.slice(2, 4)) - 1;
        const day = Number(digits.slice(4, 6));
        const date = new Date(Date.UTC(year, month, day));
        return Number.isNaN(date.getTime()) ? null : date;
    }

    if (digits.length >= 8) {
        const year = Number(digits.slice(0, 4));
        const month = Number(digits.slice(4, 6)) - 1;
        const day = Number(digits.slice(6, 8));
        const hours = digits.length >= 10 ? Number(digits.slice(8, 10)) : 0;
        const minutes = digits.length >= 12 ? Number(digits.slice(10, 12)) : 0;
        const seconds = digits.length >= 14 ? Number(digits.slice(12, 14)) : 0;
        const date = new Date(Date.UTC(year, month, day, hours, minutes, seconds));
        return Number.isNaN(date.getTime()) ? null : date;
    }

    return null;
}

export function mapOfxOrderType(tag: string, rawType: unknown) {
    const normalized = (rawType || '').toString().trim().toUpperCase();
    switch (tag) {
        case 'BUYOPT':
            return normalized === 'BUYTOCLOSE' ? 'BTC' : 'BTO';
        case 'SELLOPT':
            return normalized === 'SELLTOCLOSE' ? 'STC' : 'STO';
        case 'BUYSTOCK':
            return normalized === 'BUYTOCOVER' ? 'BTC' : 'BTO';
        case 'SELLSTOCK':
            if (normalized === 'SELLSHORT') {
                return 'STO';
            }
            // Units are negative in every sale; only SELLSHORT opens a position.
            return 'STC';
        default:
            return 'BTO';
    }
}

export function extractOfxTransactions(this: OfxContext, doc: OfxElementNode, securities: Map<string, OfxSecurity>) {
    const transactions: ImportTransaction[] = [];
    const invTranList = doc.getElementsByTagName('INVTRANLIST')[0];
    if (!invTranList) {
        return transactions;
    }

    const getText = (root: OfxElementNode | null, tag: string) => {
        if (!root) {
            return '';
        }
        const node = root.getElementsByTagName(tag)[0];
        return node ? (node.textContent ?? '').trim().replace(/[<>]/g, '') : '';
    };

    Array.from(invTranList.children).forEach((node) => {
        const tag = node.tagName;
        if (!['BUYOPT', 'SELLOPT', 'BUYSTOCK', 'SELLSTOCK'].includes(tag)) {
            return;
        }

        const detailNode = tag === 'BUYOPT' || tag === 'BUYSTOCK'
            ? node.getElementsByTagName('INVBUY')[0]
            : node.getElementsByTagName('INVSELL')[0];
        if (!detailNode) {
            return;
        }

        const invTran = detailNode.getElementsByTagName('INVTRAN')[0];
        const externalIdRaw = getText(invTran, 'FITID') || getText(node, 'FITID');
        const sanitizedExternalId = this.sanitizeExternalLegId(externalIdRaw);
        if (!sanitizedExternalId) {
            return;
        }

        const dtTradeRaw = getText(invTran, 'DTTRADE') || getText(node, 'DTTRADE');
        const tradeDate = this.parseOfxDate(dtTradeRaw);
        const tradeDateIso = tradeDate ? tradeDate.toISOString().slice(0, 10) : '';
        const digitKey = (dtTradeRaw || '').replace(/[^0-9]/g, '');
        const timeKey = digitKey.length >= 14 ? digitKey.slice(0, 14) : digitKey.slice(0, 8) || tradeDateIso.replace(/-/g, '');

        const securityId = getText(detailNode, 'UNIQUEID');
        const security = securityId ? securities.get(securityId) : null;

        const units = parseOfxAmount(getText(detailNode, 'UNITS'));
        const unitPrice = parseOfxAmount(getText(detailNode, 'UNITPRICE'));
        const total = parseOfxAmount(getText(detailNode, 'TOTAL'));
        const fees = OFX_COST_TAGS.reduce((sum, cost) => sum + Math.abs(parseOfxAmount(getText(detailNode, cost))), 0);

        const rawOrderType = tag === 'BUYOPT'
            ? getText(node, 'OPTBUYTYPE')
            : tag === 'SELLOPT'
                ? getText(node, 'OPTSELLTYPE')
                : tag === 'BUYSTOCK'
                    ? getText(node, 'BUYTYPE')
                    : getText(node, 'SELLTYPE');

        const orderType = this.mapOfxOrderType(tag, rawOrderType);
        const actionSide = this.mapOrderTypeToActionSide(orderType);

        const isOption = tag.includes('OPT');
        let underlying = '';
        let optionType = '';
        let strike: number | null = null;
        let expiration = '';
        let multiplier = isOption ? 100 : 1;
        let ticker = '';

        if (security && security.option) {
            underlying = (security.option.underlying || '').toUpperCase();
            optionType = security.option.type || '';
            strike = Number.isFinite(Number(security.option.strike)) ? Number(security.option.strike) : null;
            expiration = security.option.expiration || '';
            multiplier = security.option.multiplier || multiplier;
            ticker = underlying;
        } else if (security) {
            const inferredTicker = (security.ticker || security.name || '').split(' ')[0].trim();
            ticker = inferredTicker.toUpperCase();
            if (isOption) {
                const parsed = this.parseOptionContractSymbol(security.ticker || security.name || '');
                if (parsed) {
                    underlying = parsed.underlying.toUpperCase();
                    optionType = parsed.type;
                    strike = parsed.strike;
                    expiration = parsed.expiration;
                    multiplier = parsed.multiplier || multiplier;
                    ticker = underlying;
                }
            } else {
                underlying = ticker;
            }
        }

        if (!ticker) {
            ticker = (underlying || '').toUpperCase();
        }

        const underlyingSymbol = (underlying || ticker || '').toUpperCase();
        const categoryLabel = isOption ? 'OPTION' : 'STOCK';
        const baseKeyParts = [
            timeKey || tradeDateIso.replace(/-/g, ''),
            underlyingSymbol,
            actionSide.side,
            categoryLabel
        ];
        if (isOption) {
            baseKeyParts.push(expiration || '');
        }
        const groupKey = baseKeyParts.filter(Boolean).join('|') || sanitizedExternalId;

        transactions.push({
            externalId: sanitizedExternalId,
            groupKey,
            tag,
            orderType,
            tradeDate: tradeDateIso,
            tradeTimeKey: timeKey,
            ticker,
            underlying: (underlying || ticker || '').toUpperCase(),
            optionType: optionType || (isOption ? (rawOrderType && rawOrderType.includes('CALL') ? 'CALL' : 'PUT') : ''),
            strike,
            expiration,
            multiplier: multiplier || (isOption ? 100 : 1),
            quantity: Math.abs(units),
            price: Math.abs(unitPrice),
            total,
            fees,
            category: isOption ? 'OPTION' : 'STOCK',
            securityId,
            memo: getText(invTran, 'MEMO') || '',
            currency: getText(detailNode, 'CURSYM') || getText(node, 'CURSYM') || 'USD'
        });
    });

    return transactions;
}
