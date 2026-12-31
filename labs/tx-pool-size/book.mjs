// 원고에서 코드 조각과 값을 꺼낸다.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/14-pool-size.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((section) => section.blocks);

export const bookText = JSON.stringify(chapter);
export const factOf = (label) => chapter.situation.facts.find((fact) => fact.label === label).value;
export const codeOf = (title) => {
  const found = blocks.find((block) => block.code?.title === title);
  if (!found) throw new Error(`원고에 없는 코드: ${title}`);
  return found.code.source;
};
export const experimentRows = (index) =>
  blocks.filter((block) => block.experiment)[index].experiment.output.split('\n').map((line) => line.split('\t'));
export const figureOf = (answers) => blocks.find((block) => block.figure?.answers === answers).figure.diagram;
// 원고의 TypeScript 조각을 함수 하나로 감싸 실행한다.
export const evaluate = (source, scope) => {
  const wrapped = stripTypeScriptTypes(`async function run(${Object.keys(scope).join(', ')}) {\n${source}\n}`);
  return new Function(`${wrapped}\nreturn run;`)()(...Object.values(scope));
};
