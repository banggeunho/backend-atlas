// 넘기는 동안 바뀌는 목록. 정답(처음부터 끝까지 있던 상품)을 목록 스스로 안다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const SIZE = 100;
const ORDERS = {
  newest: (a, b) => b.id - a.id,
  updated: (a, b) => b.at - a.at || b.id - a.id,
  id: (a, b) => a.id - b.id,
};

export const makeList = (count = 5000, seed = 11) => {
  const random = seeded(seed);
  let items = Array.from({ length: count }, (_, i) => ({ id: i + 1, at: i + 1 }));
  let clock = count;
  const original = new Set(items.map(({ id }) => id));
  const sorted = (order) => [...items].sort(ORDERS[order]);
  return {
    stayed: () => items.filter(({ id }) => original.has(id)).map(({ id }) => id),
    remove: (n) => { for (let i = 0; i < n; i += 1) items.splice(pickOne(random, items.length), 1); },
    add: (n) => { for (let i = 0; i < n; i += 1) { clock += 1; items.push({ id: clock, at: clock }); } },
    update: (n) => {
      items = [...items];
      for (let i = 0; i < n; i += 1) { clock += 1; const at = pickOne(random, items.length); items[at] = { ...items[at], at: clock }; }
    },
    byOffset: (offset) => sorted('newest').slice(offset, offset + SIZE),
    afterUpdated: (last) => sorted('updated').filter((item) => !last || ORDERS.updated(last, item) < 0).slice(0, SIZE),
    afterId: (id) => sorted('id').filter((item) => item.id > id).slice(0, SIZE),
  };
};

// 꽉 찬 쪽을 받을 때마다 change로 목록을 바꾼다. 받은 상품 번호를 순서대로 돌려준다.
const walk = (list, change, next) => {
  const got = [];
  for (let page = next(null, 0); page.length; page = next(page.at(-1), got.length)) {
    got.push(...page.map(({ id }) => id));
    if (page.length === SIZE) change(list);
  }
  return got;
};
export const WAYS = {
  offset: (list, change) => walk(list, change, (_last, n) => list.byOffset(n)),
  overlap: (list, change) => {
    let pages = 0;
    return walk(list, change, () => { pages += 1; return list.byOffset((pages - 1) * (SIZE - 10)); });
  },
  updated: (list, change) => walk(list, change, (last) => list.afterUpdated(last)),
  id: (list, change) => walk(list, change, (last) => list.afterId(last?.id ?? 0)),
};
export const measure = (way, change) => {
  const list = makeList();
  const got = WAYS[way](list, change);
  const seen = new Set(got);
  return { missed: list.stayed().filter((id) => !seen.has(id)).length, twice: got.length - seen.size };
};
