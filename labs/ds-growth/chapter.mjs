import { readFileSync } from 'node:fs';

// 원고를 읽어 본문의 숫자와 코드를 실습과 대조한다.
const chapter = JSON.parse(readFileSync(new URL('../../content/data-structures/01-growth.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((section) => section.blocks);
const figures = blocks.flatMap((block) => [block.figure, block.card?.figure]).filter(Boolean);

const must = (value, name) => {
  if (value === undefined) throw new Error(`원고에서 찾지 못함: ${name}`);
  return value;
};

export const text = JSON.stringify(chapter);
export const practice = JSON.stringify(chapter.practice);
export const animation = chapter.animation;
export const codeOf = (title) => must(blocks.find((block) => block.code?.title === title), title).code.source;
export const diagramOf = (answers) => must(figures.find((figure) => figure.answers === answers), answers).diagram;
export const cellsOf = (answers) =>
  diagramOf(answers).rows.map(({ label, cells }) => [label, ...cells.map((cell) => cell.text ?? cell)]);
export const experiments = blocks.filter((block) => block.experiment)
  .map(({ experiment }) => experiment.output.split('\n').slice(1).map((line) => line.split('\t')));

const UNITS = { '': 1, 천: 1e3, 만: 1e4, 억: 1e8 };

// "9.3만"은 9.3만으로 반올림되는 값이면 맞다.
export const matches = (written, actual) => {
  const [, digits, unit] = must(written.match(/([\d,.]+)([천만억]?)/) ?? undefined, written);
  const decimals = digits.split('.')[1]?.length ?? 0;
  return (actual / UNITS[unit]).toFixed(decimals) === digits.replaceAll(',', '');
};

const define = (source, name) => new Function(`${source}\nreturn ${name};`)();
const asFunction = (source) => define(`function build(orders, products) {\n${source}\nreturn rows;\n}`, 'build');

export const buildRowsSlow = asFunction(codeOf('멈춘 코드'));
export const buildRows = asFunction(codeOf('고친 코드'));
export const countWork = define(codeOf('find와 includes를 따로 세는 함수'), 'countWork');
