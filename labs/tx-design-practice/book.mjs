// 이 장과 앞 장의 원고에서 코드와 표를 꺼낸다. 호스트의 시험과 컨테이너 안의 장면이 함께 쓴다.
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../../content/transactions/${name}.json`, import.meta.url), 'utf8'));
const blocksOf = (chapter) => chapter.sections.flatMap((section) => section.blocks);
const NAMES = { 2: '02-lost-update', 3: '03-write-skew', 8: '08-job-queue', 9: '09-hot-row', 13: '13-external-call', 17: '17-design-practice' };

export const chapter = read(NAMES[17]);
export const text = JSON.stringify(chapter);
export const codeOf = (title, number = 17) => {
  const found = blocksOf(read(NAMES[number])).find((block) => block.code?.title === title);
  if (!found) throw new Error(`${number}장 원고에 없는 코드: ${title}`);
  return found.code.source;
};
export const statements = (title, number) =>
  codeOf(title, number).split(';').map((part) => part.replace(/^--.*$/gm, '').trim()).filter((part) => part && !['BEGIN', 'COMMIT'].includes(part));
// 원고의 함수를 그대로 만든다. scope에는 코드가 밖에서 가져다 쓰는 이름을 넣는다.
export const evaluate = (title, name, scope = {}, number = 17) =>
  new Function(...Object.keys(scope), `${codeOf(title, number)}\nreturn ${name};`)(...Object.values(scope));
const commitTitle = blocksOf(read(NAMES[2])).find((block) => block.code?.source.includes('function commitIf')).code.title;
export const commitIf = evaluate(commitTitle, 'commitIf', {}, 2);
// 머리글과 첫 칸까지 표 전체를 돌려준다.
export const experimentTable = (index) =>
  blocksOf(chapter).filter((block) => block.experiment)[index].experiment.output.split('\n').map((line) => line.split('\t'));
export const figureOf = (answers) => blocksOf(chapter).find((block) => block.figure?.answers === answers).figure.diagram;
