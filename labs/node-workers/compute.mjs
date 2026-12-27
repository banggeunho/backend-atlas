import { percentile } from './stats.mjs';
import { buildTable, findSimilar } from './table.mjs';

// 다른 일이 없을 때 계산 하나가 걸리는 시간.
const table = buildTable();
const timed = (id) => {
  const startedAt = performance.now();
  findSimilar(table, id);
  return performance.now() - startedAt;
};
for (let id = 0; id < 100; id += 1) timed(id);
const times = Array.from({ length: 300 }, (_, i) => timed((i * 37) % 1000));
console.log(['계산 하나', percentile(times, 50).toFixed(2), percentile(times, 95).toFixed(2)].join('\t'));
