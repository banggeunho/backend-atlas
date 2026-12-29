// 원고에서 코드 조각과 값을 꺼낸다.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/15-pooler.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((section) => section.blocks);

export const bookText = JSON.stringify(chapter);
export const factOf = (label) => chapter.situation.facts.find((fact) => fact.label === label).value;
export const codeOf = (title) => {
  const found = blocks.find((block) => block.code?.title === title);
  if (!found) throw new Error(`원고에 없는 코드: ${title}`);
  return found.code.source;
};
export const cardOf = (term) => blocks.find((block) => block.card?.term === term).card;
export const experimentRows = (index) =>
  blocks.filter((block) => block.experiment)[index].experiment.output.split('\n').map((line) => line.split('\t'));
export const figureOf = (answers) => blocks.find((block) => block.figure?.answers === answers).figure.diagram;
// 원고의 TypeScript 조각을 함수 하나로 감싸 실행한다.
export const evaluate = (source, scope) => {
  const wrapped = stripTypeScriptTypes(`async function run(${Object.keys(scope).join(', ')}) {\n${source}\n}`);
  return new Function(`${wrapped}\nreturn run;`)()(...Object.values(scope));
};

// 원고의 설정을 DB 목록과 [pgbouncer] 아래의 값으로 나눈다. 바꾸는 것은 DB의 주소뿐이다.
export const poolerConfig = () => {
  const [databases, text] = codeOf('PgBouncer 설정에서 바꾼 값').replace('host=db.internal', 'host=127.0.0.1').split('[pgbouncer]');
  return { databases, text };
};
