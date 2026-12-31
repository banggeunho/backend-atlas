import { escapeHtml, inline } from '../text.mjs';

const toCell = (cell) => (typeof cell === 'string' ? { text: cell } : cell);

const drawCell = (cell) => {
  const { text, tone } = toCell(cell);
  return `<td${tone ? ` class="c-${tone}"` : ''}>${inline(text)}</td>`;
};

// 짧은 영어 낱말이 좁은 첫 칸에서 한 글자씩 꺾이지 않게 한다.
const SHORT_WORD = /^`?[\w./-]{2,12}`?$/;
const rowHead = (label) => `<th scope="row"${SHORT_WORD.test(label) ? ' class="word"' : ''}>${inline(label)}</th>`;

export const table = (data, state) => {
  const head = data.columns.map((c) => `<th scope="col">${inline(c)}</th>`).join('');
  const rows = (state.rows ?? data.rows)
    .map((r) => `<tr>${rowHead(r.label)}${r.cells.map(drawCell).join('')}</tr>`)
    .join('');
  return `<div class="table"><table aria-label="${escapeHtml(data.label)}"><thead><tr><td></td>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
};
