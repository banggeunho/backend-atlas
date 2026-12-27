// 책에 실은 코드와 같은 내용이다. lab.test.mjs가 두 글이 같은지 확인한다.
// 파일은 새것부터. null은 삭제 표시다
const get = (table, files, key) => {
  for (const part of [table, ...files])
    if (part.has(key))
      return part.get(key) ?? undefined;
};

const compact = (files, withOldest) => {
  const newest = new Map();
  // 먼저 나온 것이 새것이다
  for (const file of files)
    for (const [key, value] of file)
      if (!newest.has(key))
        newest.set(key, value);
  const keep = ([, value]) =>
    value !== null || !withOldest;
  return new Map([...newest].filter(keep)
    .sort(([a], [b]) => a - b));
};

// 여기부터는 책에 싣지 않은 부분이다.
export { compact, get };
