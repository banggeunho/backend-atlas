import { MIXERS, createHash, createTable } from './table.mjs';

export const FULL = 4_194_304;
export const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

// 가득 찬 표에 하나를 더 넣고, 옛 표가 빌 때까지 새 키를 이어 넣는다.
export const countMoves = ({ keys, seed, mixer, stepwise }) => {
  const table = createTable({ hash: createHash(seed, mixer), stepwise });
  const result = { max: 0, total: 0, atGrow: 0, extra: 0 };
  const add = (key) => {
    const moved = table.add(key);
    result.max = Math.max(result.max, moved);
    result.total += moved;
  };
  let key = 0;
  while (key < keys + 1) add((key += 1));
  result.atGrow = result.total;
  while (table.moving()) {
    add((key += 1));
    result.extra += 1;
  }
  return { ...result, buckets: table.buckets() };
};

if (process.argv[1] === import.meta.filename) {
  for (const mixer of MIXERS) for (const seed of SEEDS) {
    console.log(mixer, seed, JSON.stringify(countMoves({ keys: FULL, seed, mixer, stepwise: true })));
  }
  console.log('한 번에', JSON.stringify(countMoves({ keys: FULL, seed: 1, stepwise: false })));
}
