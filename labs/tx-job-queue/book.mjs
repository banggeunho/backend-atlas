// 원고의 코드 조각과 표를 꺼낸다. 호스트의 시험과 컨테이너 안의 장면이 함께 쓴다.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

export const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/08-job-queue.json', import.meta.url), 'utf8'));
const second = JSON.parse(readFileSync(new URL('../../content/transactions/02-lost-update.json', import.meta.url), 'utf8'));
export const blocks = chapter.sections.flatMap((section) => section.blocks);

export const codeOf = (title) => {
  const found = blocks.find((block) => block.code?.title === title);
  if (!found) throw new Error(`원고에 없는 코드: ${title}`);
  return found.code.source;
};
export const statements = (title) =>
  codeOf(title).split(';').map((part) => part.replace(/^--.*$/gm, '').trim()).filter(Boolean);
// 머리글까지 줄마다 칸으로 나눈다.
export const experimentTable = (index) =>
  blocks.filter((block) => block.experiment)[index].experiment.output.split('\n').map((line) => line.split('\t'));
export const figureOf = (answers) => blocks.find((block) => block.figure?.answers === answers).figure.diagram;
export const text = JSON.stringify(chapter);

// 문제가 된 코드를 함수로 감싼다. db, mailQueue, order는 부르는 쪽이 준다.
export const problemCode = () => {
  const source = stripTypeScriptTypes(`const place = async (db: any, mailQueue: any, order: any, Order: any) => {\n${codeOf('문제가 된 저장 코드')}\n};`, { mode: 'transform' });
  return new Function(`${source}\nreturn place;`)();
};
// 원고의 함수를 그대로 만든다. 커밋하거나 롤백하는 함수는 2장의 원고에서 읽는다.
const evaluate = (source, name, scope = {}) =>
  new Function(...Object.keys(scope), `${source}\nreturn ${name};`)(...Object.values(scope));
const commitCode = second.sections.flatMap((section) => section.blocks).find((block) => block.code?.source.includes('function commitIf')).code.source;
export const commitIf = evaluate(commitCode, 'commitIf');
export const replaceOnce = (source, from, to) => {
  if (source.split(from).length !== 2) throw new Error(`한 번만 있어야 함: ${from}`);
  return source.replace(from, to);
};
export const finishPoint = (commit, edit = (source) => source) =>
  evaluate(edit(codeOf('결과와 완료 표시를 함께 커밋하기')), 'finishPoint', { commitIf: commit });
// 진단 순서의 '볼 것'에 적은 SQL.
export const stepQuery = (index) => blocks.find((block) => block.steps).steps[index].look.match(/`(SELECT [^`]+);`/)[1];
