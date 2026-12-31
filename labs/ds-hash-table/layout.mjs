// V8의 Map처럼 넣은 순서대로 자리를 채우고, 버킷에는 가장 최근 자리만 적는 작은 표.
const NONE = -1;

export const layout = (keys, capacity) => {
  const buckets = new Array(capacity / 2).fill(NONE);
  const entries = keys.map((key, at) => {
    const bucket = key % buckets.length; // 실제 해시 대신 나머지를 쓴다
    const next = buckets[bucket];
    buckets[bucket] = at;
    return { key, next };
  });
  return { buckets, entries };
};

export const compareCount = ({ buckets, entries }, key) => {
  let count = 0;
  for (let at = buckets[key % buckets.length]; at !== NONE; at = entries[at].next) {
    count += 1;
    if (entries[at].key === key) break;
  }
  return count;
};
