import { TopK, bySold, counting } from './heap.mjs';
import { inputs } from './inputs.mjs';

export const fullSort = (items, k) => {
  const compare = counting((a, b) => bySold(b, a));
  const top = [...items].sort(compare).slice(0, k);
  return { compares: compare.calls, kept: items.length, top };
};

export const heapTop = (items, k) => {
  const compare = counting(bySold);
  const best = new TopK(k, compare);
  items.forEach((item) => best.add(item));
  const compares = compare.calls;
  const top = best.list();
  return { compares, finishing: compare.calls - compares, replaced: best.replaced, kept: best.heap.length, top };
};

// 섞인 입력에서 i번째 상품이 지금까지의 상위 k 안에 들 확률은 k / i다.
export const expectedReplacements = (n, k) => {
  let sum = 0;
  for (let i = k + 1; i <= n; i += 1) sum += k / i;
  return sum;
};

if (process.argv[1] === import.meta.filename) {
  for (const seed of [1, 2, 3, 4, 5]) {
    for (const [name, items] of Object.entries(inputs(200_000, seed))) {
      const { top: a, ...sort } = fullSort(items, 100);
      const { top: b, ...heap } = heapTop(items, 100);
      console.log(seed, name, JSON.stringify({ sort, heap, same: a.every((x, i) => x.id === b[i].id) }));
    }
  }
  console.log('교체 기댓값', expectedReplacements(200_000, 100), expectedReplacements(400_000, 100));
  for (const n of [100_000, 400_000]) { const i = inputs(n, 1).mixed; console.log(n, fullSort(i, 100).compares, heapTop(i, 100).compares, heapTop(i, 100).replaced); }
  for (const k of [1000, 20_000, 100_000]) { const i = inputs(200_000, 1).mixed; const h = heapTop(i, k); console.log('k', k, h.compares, h.finishing, h.replaced); }
}
