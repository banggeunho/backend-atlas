// 0장의 계산. 잰 값이 아니라 조건을 정해 셈한 값이다.
export const bucketsOf = (ids, count) =>
  Array.from({ length: count }, (_, bucket) => ids.filter((id) => id % count === bucket));

export const looksInOrder = (ids, target) => {
  const at = ids.indexOf(target);
  return at < 0 ? ids.length : at + 1;
};

export const averageScan = (n) => (n + 1) / 2;

// 키가 고르게 흩어질 때, 있는 키 하나를 찾으며 보는 평균 개수
export const averageInBucket = (n, buckets) => 1 + (n - 1) / (2 * buckets);

export const treeLevels = (keys, perPage) => {
  let levels = 1;
  while (perPage ** levels < keys) levels += 1;
  return levels;
};

export const binarySearchSteps = (n) => Math.ceil(Math.log2(n + 1));

export const serversFor = (bytes, bytesPerServer) => Math.ceil(bytes / bytesPerServer);

export const movedKeys = (hashes, before, after) => hashes.filter((h) => h % before !== h % after);
