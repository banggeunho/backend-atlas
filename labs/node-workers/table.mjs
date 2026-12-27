// 상품마다 숫자 128개를 둔 표. 131,072개면 64MiB다.
export const DIMENSIONS = 128;
export const PRODUCTS = 131_072;

export const buildTable = (products = PRODUCTS, Memory = ArrayBuffer) => {
  const table = new Float32Array(new Memory(products * DIMENSIONS * 4));
  let seed = 7;
  for (let i = 0; i < table.length; i += 1) {
    seed = (seed * 48_271) % 2_147_483_647;
    table[i] = seed / 2_147_483_647 - 0.5;
  }
  return table;
};

const scoreOf = (table, from, to) => {
  let score = 0;
  for (let d = 0; d < DIMENSIONS; d += 1) score += table[from + d] * table[to + d];
  return score;
};

const keepBest = (best, found, size) => {
  if (best.length === size && found.score <= best.at(-1).score) return;
  const place = best.findIndex(({ score }) => score < found.score);
  best.splice(place === -1 ? best.length : place, 0, found);
  best.length = Math.min(best.length, size);
};

// 표 전체를 훑어 점수가 높은 상품을 고른다.
export const findSimilar = (table, id, size = 10) => {
  const best = [];
  for (let other = 0; other < table.length / DIMENSIONS; other += 1) {
    if (other !== id) keepBest(best, { id: other, score: scoreOf(table, id * DIMENSIONS, other * DIMENSIONS) }, size);
  }
  return best.map((found) => found.id);
};
