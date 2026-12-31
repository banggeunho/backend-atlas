// 본문에 싣는 코드. 문자열 키를 여러 Map으로 나눈다.
const maps = Array.from(
  { length: 4 }, () => new Map());

export const mapFor = (key) => {
  let hash = 0;
  for (const ch of key) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return maps[(hash >>> 0) % maps.length];
};
