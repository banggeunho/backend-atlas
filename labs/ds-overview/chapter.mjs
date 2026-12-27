import { readFileSync } from 'node:fs';

// 원고를 읽어 본문의 숫자를 계산과 대조한다.
const chapter = JSON.parse(readFileSync(new URL('../../content/data-structures/00-overview.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((section) => section.blocks);
const figures = blocks.flatMap((block) => [block.figure, block.card?.figure]).filter(Boolean);

export const text = JSON.stringify(chapter);
export const answer = chapter.predict.options.find((option) => option.correct).text;
export const question = chapter.predict.question;

export const cellsOf = (answers) => {
  const figure = figures.find((candidate) => candidate.answers === answers);
  if (!figure) throw new Error(`원고에서 찾지 못함: ${answers}`);
  return figure.diagram.rows.map(({ label, cells }) => [label, ...cells.map((cell) => cell.text ?? cell)]);
};

export const experiment = Object.fromEntries(
  blocks.find((block) => block.experiment).experiment.output.split('\n').slice(1)
    .map((line) => line.split('\t')).map(([name, ...cells]) => [name, cells]));
