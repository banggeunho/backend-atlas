// 원고의 JSON에서 표, 그림, 코드, 글을 꺼낸다.
import { readFileSync } from 'node:fs';

const FILE = new URL('../../content/data-structures/03-cache-eviction.json', import.meta.url);
export const chapter = JSON.parse(readFileSync(FILE, 'utf8'));
const blocks = chapter.sections.flatMap((section) => section.blocks);

const only = (found, name) => {
  if (found.length === 1) return found[0];
  throw new Error(`원고에서 하나만 있어야 함(${found.length}개): ${name}`);
};
const cellText = (cell) => cell.text ?? cell;
const rowsOf = (rows) => rows.map((row) => [row.label, ...row.cells.map(cellText)]);

const figures = blocks.flatMap((block) => block.figure ?? block.card?.figure ?? []);
const figure = (start) => only(figures.filter((f) => f.answers.startsWith(start)), start).diagram;

export const bars = (start) => Object.fromEntries(figure(start).rows.map((row) => [row.label, row.display]));
export const table = (start) => rowsOf(figure(start).rows);
export const states = (start) =>
  Object.fromEntries(figure(start).states.map((state) => [state.id, rowsOf(state.rows)]));
export const experiment = (start) => {
  const { output } = only(blocks.filter((b) => b.experiment?.setup.startsWith(start)), start).experiment;
  return output.split('\n').slice(1).map((line) => line.split('\t'));
};
export const code = (title) => only(blocks.filter((b) => b.code?.title.startsWith(title)), title).code.source;
export const text = JSON.stringify(chapter);

// 원고의 코드를 그대로 실행하고, 끝에 적은 이름을 꺼낸다.
export const runCode = (source, names, given = {}) =>
  new Function(...Object.keys(given), `${source.replaceAll('export ', '').replace(/^import .*$/gm, '')}\nreturn { ${names} };`)(...Object.values(given));
