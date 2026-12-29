// 원고의 코드 조각과 표를 꺼낸다. 호스트의 시험과 컨테이너 안의 장면이 함께 쓴다.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

export const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/13-external-call.json', import.meta.url), 'utf8'));
export const blocks = chapter.sections.flatMap((section) => section.blocks);
export const text = JSON.stringify(chapter);

const eighth = JSON.parse(readFileSync(new URL('../../content/transactions/08-job-queue.json', import.meta.url), 'utf8'));
// 작업 테이블은 8장의 원고에서 읽는다.
export const JOB_TABLE = eighth.sections.flatMap((section) => section.blocks).find((block) => block.code?.title === '작업 테이블').code.source;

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
export const stepQuery = (index) => blocks.find((block) => block.steps).steps[index].look.match(/`(SELECT [^`]+);`/)[1];

const compile = (title, params, body) => {
  const source = stripTypeScriptTypes(`const f = async (${params}) => {\n${body ?? codeOf(title)}\n};`, { mode: 'transform' });
  return new Function(`${source}\nreturn f;`)();
};
export const problemCode = () => compile('문제가 된 주문 코드', 'db, stock, payments, order, item, Order');
// 줄 수를 보고 나누는 원고의 함수. commitIf와 문장을 보내는 함수는 부르는 쪽이 준다.
const evaluate = (title, name, scope) =>
  new Function(...Object.keys(scope), `${codeOf(title)}\nreturn ${name};`)(...Object.values(scope));
export const saveCode = (scope) => evaluate('줄 수를 보고 저장과 확정 나누기', 'save', scope);
export const confirmCode = (scope) => evaluate('줄 수를 보고 저장과 확정 나누기', 'confirm', scope);
export const expireCode = (scope) => evaluate('첫 문장이 1줄일 때만 풀기', 'expire', scope);
export const flowCode = () => compile('주문 요청 하나의 흐름', 'req, { reserve, start, finish, answer, payments, log }');
