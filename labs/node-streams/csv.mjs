const NEEDS_QUOTE = /[",\r\n]/;

const toCell = (value) => {
  const text = String(value);
  return NEEDS_QUOTE.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const toLine = (row) => `${Object.values(row).map(toCell).join(',')}\r\n`;

export const toCsv = (rows) => rows.map(toLine).join('');

export async function* toCsvParts(batches) {
  for await (const rows of batches) yield toCsv(rows);
}
