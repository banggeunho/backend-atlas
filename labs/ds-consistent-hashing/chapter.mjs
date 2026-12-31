import { readFileSync } from 'node:fs';

const FILE = new URL('../../content/data-structures/10-consistent-hashing.json', import.meta.url);
export const chapter = JSON.parse(readFileSync(FILE, 'utf8'));
const blocks = chapter.sections.flatMap((s) => s.blocks);
const cards = blocks.flatMap((b) => (b.card ? [b.card] : []));
export const experiments = blocks.flatMap((b) => (b.experiment ? [b.experiment] : []));
const figures = [...blocks.flatMap((b) => (b.figure ? [b.figure] : [])), ...cards.map((c) => c.figure)];

const found = (value, name) => {
  if (!value) throw new Error(`원고에 없음: ${name}`);
  return value;
};
export const figure = (label) => found(figures.find((f) => f.diagram.label === label), label).diagram;
export const code = (title) => found(blocks.find((b) => b.code?.title === title), title).code.source;
export const textOf = (cell) => (typeof cell === 'string' ? cell : cell.text);
export const rowsOf = (output) => output.split('\n').slice(1).map((line) => line.split('\t'));
export const numbers = (text) => (text.match(/[\d.]+/g) ?? []).map(Number);
export const allText = JSON.stringify(chapter);
