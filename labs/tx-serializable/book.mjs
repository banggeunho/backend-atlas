// 원고의 코드 조각과 표를 꺼내 그대로 실행하고 견줄 수 있게 만든다.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

export const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/04-serializable.json', import.meta.url), 'utf8'));
export const blocks = chapter.sections.flatMap((section) => section.blocks);
export const bookText = JSON.stringify(chapter);
export const codeOf = (title) => {
  const found = blocks.filter((block) => block.code?.title.startsWith(title));
  if (found.length !== 1) throw new Error(`원고에 하나만 있어야 하는 코드: ${title}`);
  return found[0].code.source;
};
export const experimentRows = (index) =>
  blocks.filter((block) => block.experiment)[index].experiment.output.split('\n').slice(1).map((line) => line.split('\t'));

const compile = (source) => stripTypeScriptTypes(source.replace(/^export /gm, ''), { mode: 'transform' });
// clock으로 쉬는 시간과 무작위 값을 바꿔 넣을 수 있다.
export const bookRunner = (clock = { setTimeout, Math }) =>
  new Function(...Object.keys(clock), `${compile(codeOf('트랜잭션 전체를'))}\nreturn runAgain;`)(...Object.values(clock));
// 원고의 콜백을 주문 하나로 묶는다. scope가 countBought, saveOrder, OverLimit을 준다.
export const bookPurchase = (scope) => {
  const body = compile(`async function buy(db, customerId, quantity) {\n${codeOf('콜백 안에서')}\n}`);
  return new Function(...Object.keys(scope), `${body}\nreturn buy;`)(...Object.values(scope));
};
