// 원고의 코드 조각, 표, 그림의 값을 꺼낸다. 호스트의 시험과 컨테이너 안의 장면이 함께 쓴다.
import { readFileSync } from 'node:fs';

export const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/09-hot-row.json', import.meta.url), 'utf8'));
export const blocks = chapter.sections.flatMap((section) => section.blocks);
export const text = blocks.map((block) => block.text ?? '').join('\n');

export const codeOf = (title) => {
  const found = blocks.find((block) => block.code?.title === title);
  if (!found) throw new Error(`원고에 없는 코드: ${title}`);
  return found.code.source;
};
export const statements = (title) =>
  codeOf(title).split(';').map((part) => part.replace(/^--.*$/gm, '').trim()).filter(Boolean);
// 머리글과 첫 칸까지 표 전체를 돌려준다.
export const experimentTable = (index) =>
  blocks.filter((block) => block.experiment)[index].experiment.output.split('\n').map((line) => line.split('\t'));
export const figureOf = (answers) => blocks.find((block) => block.figure?.answers === answers).figure.diagram;
// 진단 순서의 '볼 것'에 적은 SQL.
export const stepQuery = (index) => blocks.find((block) => block.steps).steps[index].look.match(/`(SELECT [^`]+);`/)[1];

// 원고의 함수를 그대로 만든다. scope에는 코드가 밖에서 가져다 쓰는 이름을 넣는다.
export const evaluate = (source, name, scope = {}) =>
  new Function(...Object.keys(scope), `${source}\nreturn ${name};`)(...Object.values(scope));
// 커밋하거나 롤백하는 함수는 2장의 원고에서 읽는다.
const second = JSON.parse(readFileSync(new URL('../../content/transactions/02-lost-update.json', import.meta.url), 'utf8'));
const commitCode = second.sections.flatMap((section) => section.blocks).find((block) => block.code?.source.includes('function commitIf')).code.source;
export const commitIf = evaluate(commitCode, 'commitIf');
export const placeOrder = (scope) => evaluate(codeOf('재고를 마지막에 줄이는 주문'), 'placeOrder', { commitIf, ...scope });
// first는 무작위 대신 고를 첫 조각이다.
export const takeShard = (first) => evaluate(codeOf('고른 조각이 비면 다른 조각에서'), 'takeShard', { Math: { ...Math, floor: Math.floor, random: () => first() / 10 } });
export const TAKE_SHARD = evaluate(codeOf('고른 조각이 비면 다른 조각에서'), 'TAKE_SHARD');
