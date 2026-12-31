// 원고의 코드 조각과 표를 꺼낸다. 호스트의 시험과 컨테이너 안의 장면이 함께 쓴다.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

export const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/16-diagnosis.json', import.meta.url), 'utf8'));
export const blocks = chapter.sections.flatMap((section) => section.blocks);
export const text = JSON.stringify(chapter);

export const codeOf = (title) => {
  const found = blocks.find((block) => block.code?.title === title);
  if (!found) throw new Error(`원고에 없는 코드: ${title}`);
  return found.code.source;
};
const compile = (params, body) => {
  const source = stripTypeScriptTypes(`const f = async (${params}) => {\n${body}\n};`, { mode: 'transform' });
  return new Function(`${source}\nreturn f;`)();
};

export const SESSIONS = '앱 서버 한 대의 세션 보기';
export const UNNAMED = '이름이 없을 때 세션 보기';
export const HEADS = '줄의 맨 앞 찾기';
export const LINE = '기다리는 연결과 막은 연결 보기';
export const poolCode = () => compile('db', `${codeOf('앱에서 풀의 상태 읽기')}\nreturn { borrowed, waiting };`);
export const tagCode = () => compile('manager, requestId', codeOf('요청의 번호를 세션에 붙이기'));
