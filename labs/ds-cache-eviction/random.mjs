// 시드로 같은 순서를 다시 만드는 난수(mulberry32).
export const createRandom = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

// k번째로 인기 있는 상품을 1/k^skew에 비례해 고른다.
export const createZipf = ({ size, skew, random }) => {
  const sums = new Float64Array(size);
  let total = 0;
  for (let i = 0; i < size; i += 1) sums[i] = total += 1 / (i + 1) ** skew;
  return () => {
    const target = random() * total;
    let low = 0;
    let high = size - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sums[middle] > target) high = middle;
      else low = middle + 1;
    }
    return low + 1;
  };
};
