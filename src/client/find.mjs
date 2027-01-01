import { isBlank, matches } from './technique-search.mjs';

export const KINDS = ['장', '영상', '기법', '용어'];

// 제목에 맞는 것을 앞에 놓고, 종류마다 몇 개만 보여 준다.
export const findIn = (entries, query, limit = 6) => {
  if (isBlank(query)) return [];
  const found = entries.filter((e) => matches(`${e.title} ${e.about} ${e.words}`, query));
  const inTitle = (e) => matches(e.title, query);
  const ordered = [...found.filter(inTitle), ...found.filter((e) => !inTitle(e))];
  return KINDS.map((kind) => ordered.filter((e) => e.kind === kind))
    .filter((list) => list.length)
    .map((list) => ({ kind: list[0].kind, total: list.length, entries: list.slice(0, limit) }));
};
