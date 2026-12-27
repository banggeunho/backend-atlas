import { createHash } from 'node:crypto';

const hash = (text) => createHash('md5')
  .update(text).digest().readUInt32LE(0);

const spotsOf = (name, count) =>
  Array.from({ length: count }, (_, i) =>
    ({ at: hash(`${name}#${i}`), name }));

export const createRing = (names, spots) => {
  const ring = names
    .flatMap((n) => spotsOf(n, spots))
    .sort((a, b) => a.at - b.at);
  return (key) => {
    const at = hash(key);
    let low = 0;
    let high = ring.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (ring[mid].at < at) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    // 끝을 지나면 처음으로 돌아간다
    return ring[low % ring.length].name;
  };
};
