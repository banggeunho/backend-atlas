// 원고의 코드 조각, 표, 그림을 꺼낸다.
import { readFileSync } from 'node:fs';

export const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/00-overview.json', import.meta.url), 'utf8'));
export const blocks = chapter.sections.flatMap((section) => section.blocks);
const only = (found, what) => {
  if (found.length !== 1) throw new Error(`원고에 하나만 있어야 함: ${what}`);
  return found[0];
};
export const codeOf = (title) => only(blocks.filter((block) => block.code?.title === title), title).code.source;
export const statementsOf = (title) => codeOf(title).replace(/--.*$/gm, '').split(';').map((sql) => sql.trim()).filter(Boolean);
export const figureOf = (answers) => {
  const figures = blocks.flatMap((block) => [block.figure, block.card?.figure]).filter(Boolean);
  return only(figures.filter((figure) => figure.answers === answers), answers);
};
const cellText = (cell) => cell.text ?? cell;
export const tableOf = (answers) => {
  const { columns, rows } = figureOf(answers).diagram;
  return { columns, rows: rows.map((row) => [row.label, ...row.cells.map(cellText)]) };
};
export const experimentOf = (index) => {
  const { output, ...rest } = blocks.filter((block) => block.experiment)[index].experiment;
  return { ...rest, rows: output.split('\n').map((line) => line.split('\t')) };
};
