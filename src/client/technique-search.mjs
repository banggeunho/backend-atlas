const squash = (value) => value.normalize('NFC').toLowerCase().replace(/[\s-]+/g, '');

// 한글을 입력하는 도중의 "지ㅌ"처럼 덜 만든 글자는 빼야 목록이 비었다 나타나기를 되풀이하지 않는다.
const wordsOf = (query) => query.normalize('NFC').replace(/[ㄱ-ㅎㅏ-ㅣ]/g, '').split(/[\s-]+/).filter(Boolean).map(squash);

export const isBlank = (query) => !wordsOf(query).length;

export const matches = (content, query) => {
  const target = squash(content);
  return wordsOf(query).every((word) => target.includes(word));
};
