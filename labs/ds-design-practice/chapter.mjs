import { readFileSync } from 'node:fs';

const load = (name) => JSON.parse(
  readFileSync(new URL(`../../content/data-structures/${name}.json`, import.meta.url), 'utf8'));
const plain = (value) => JSON.stringify(value).replaceAll('**', '').replaceAll('`', '').replaceAll('\\"', '"');
const textOf = (cell) => cell.text ?? cell;
const found = (value, name) => {
  if (!value) throw new Error(`원고에 없음: ${name}`);
  return value;
};

export const chapter = load('12-design-practice');
export const partText = (name) => plain(chapter[name]);
export const textOfChapter = (name) => plain(load(name));

const blocks = chapter.sections.flatMap((section) => section.blocks);
const figures = blocks.flatMap((block) => [block.figure, block.card?.figure]).filter(Boolean);
export const sectionText = (title) => plain(found(chapter.sections.find((s) => s.title === title), title));
export const codeOf = (title) => found(blocks.find((b) => b.code?.title === title), title).code.source;
export const cardText = (term) => plain(found(blocks.find((b) => b.card?.term === term), term));
const figureNamed = (answers) => found(figures.find((f) => f.answers === answers), answers);
export const figureOf = (answers) => figureNamed(answers).diagram;
export const figureText = (answers) => plain(figureNamed(answers));
export const cellsOf = (rows) => Object.fromEntries(rows.map(({ label, cells }) => [label, cells.map(textOf)]));
export const experimentRows = Object.fromEntries(
  found(blocks.find((b) => b.experiment), '실험').experiment.output.split('\n').slice(1)
    .map((line) => line.split('\t')).map(([label, ...cells]) => [label, cells]));
