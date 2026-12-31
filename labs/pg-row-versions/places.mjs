// 원고에서 문장 하나를 찾아, 그 문단에 나온 숫자를 순서대로 실험 결과와 견준다. 2장과 3장의 시험이 함께 쓴다.
import assert from 'node:assert/strict';

const texts = (value) => {
  if (typeof value === 'string') return [value];
  return Object.entries(value).flatMap(([key, x]) => (key === 'sources' ? [] : texts(x)));
};
// 두 자리 이상이거나 단위가 붙은 숫자만 본다. `16부터` 같은 버전과 `3장` 같은 장 번호는 뺀다.
const NUMBER = /\d[\d,.]*(?:억|만|%|MB|행|개|번)|\d[\d,]*\d장|\d[\d,.]*\d(?!부터|까지)/g;

export const numbersAt = (chapter) => {
  const all = texts(chapter);
  return (phrase, expected) => {
    const found = all.filter((text) => text.includes(phrase));
    assert.equal(found.length, 1, `한 곳이어야 함: ${phrase}`);
    assert.deepEqual(found[0].match(NUMBER), expected, phrase);
  };
};
