import { escapeHtml, inline } from '../text.mjs';

const toCell = (cell) => (typeof cell === 'string' ? { text: cell } : cell);

const drawCell = (cell) => {
  const { text, tone } = toCell(cell);
  return `<td${tone ? ` class="c-${tone}"` : ''}>${inline(text)}</td>`;
};

export const table = (data, state) => {
  const head = data.columns.map((c) => `<th scope="col">${inline(c)}</th>`).join('');
  const rows = (state.rows ?? data.rows)
    .map((r) => `<tr><th scope="row">${inline(r.label)}</th>${r.cells.map(drawCell).join('')}</tr>`)
    .join('');
  return `<div class="table"><table aria-label="${escapeHtml(data.label)}"><thead><tr><td></td>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
};
