// 원고의 코드 조각, 결과 표, 그림을 꺼낸다. 호스트의 시험과 컨테이너 안의 장면이 함께 쓴다.
import { readFileSync } from 'node:fs';

const AsyncFunction = (async () => {}).constructor;

// 조각을 그대로 실행하고, 조각이 만든 이름을 돌려준다. scope는 조각이 쓰는 바깥의 값이다.
export const evaluate = (source, scope = {}, names = []) =>
  new AsyncFunction(...Object.keys(scope), `${source}\nreturn { ${names.join(', ')} };`)(...Object.values(scope));

const found = (value, what) => {
  if (value === undefined) throw new Error(`원고에 없음: ${what}`);
  return value;
};

// 예: openChapter('redis/02-command-loop')
export const openChapter = (path) => {
  const chapter = JSON.parse(readFileSync(new URL(`../../content/${path}.json`, import.meta.url), 'utf8'));
  const blocks = chapter.sections.flatMap((section) => section.blocks);
  const all = (type) => blocks.filter((block) => block[type]).map((block) => block[type]);
  const codeOf = (title) => found(all('code').find((code) => code.title === title), `코드 ${title}`).source;
  return {
    chapter,
    text: all('text').join('\n'),
    codeOf,
    evaluate: (title, scope, names) => evaluate(codeOf(title), scope, names),
    experimentRows: (index) => found(all('experiment')[index], `실험 ${index}`).output.split('\n').slice(1).map((line) => line.split('\t')),
    figureOf: (answers) => found(all('figure').find((figure) => figure.answers === answers), `그림 ${answers}`).diagram,
    steps: all('steps')[0],
  };
};
