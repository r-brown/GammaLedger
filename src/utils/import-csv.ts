// src/utils/import-csv.ts
// Generic CSV row parser — handles quoted values with embedded commas and "" escapes.
// Migrated from class GammaLedger during the TypeScript module split.

export function parseCsvRow(line: string): string[] {
    const values: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        const nextChar = line[i + 1];

        if (inQuotes) {
            if (char === '"' && nextChar === '"') {
                current += '"';
                i++;
            } else if (char === '"') {
                inQuotes = false;
            } else {
                current += char;
            }
        } else {
            if (char === '"') {
                inQuotes = true;
            } else if (char === ',') {
                values.push(current);
                current = '';
            } else {
                current += char;
            }
        }
    }
    values.push(current);

    return values;
}

/** One row of a CSV file, and the number of the line it starts on. */
export interface CsvRow {
    text: string
    line: number
}

const hasOpenQuote = (line: string): boolean => line.split('"').length % 2 === 0;

/**
 * The rows below a header with this many columns. A quoted value may hold line breaks. A stray
 * quotation mark does not: joining lines must give a complete row, or each line stays its own.
 */
export function splitCsvRows(lines: string[], start: number, columns: number): CsvRow[] {
    const rows: CsvRow[] = [];
    for (let line = start; line < lines.length; line += 1) {
        let text = lines[line].trim();
        let last = line;
        if (hasOpenQuote(text)) {
            const end = lines.findIndex((other, index) => index > line && hasOpenQuote(other));
            const joined = end === -1 ? '' : lines.slice(line, end + 1).join('\n').trim();
            const cells = joined ? parseCsvRow(joined).length : 0;
            // Some brokers end every row with a comma.
            if (cells === columns || cells === columns + 1) {
                text = joined;
                last = end;
            }
        }
        if (text) rows.push({ text, line });
        line = last;
    }
    return rows;
}
