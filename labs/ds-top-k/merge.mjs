// 서버마다 상위 목록만 보내 합칠 때, 진짜 상위 목록과 얼마나 다른지 센다.
import { TopK } from './heap.mjs';
import { mulberry32 } from './inputs.mjs';

export const topOf = (counts, k) => {
  const best = new TopK(k);
  for (const [id, sold] of counts) best.add({ id, sold });
  return best.list();
};

const addAll = (total, list) => list.forEach(({ id, sold }) => total.set(id, (total.get(id) ?? 0) + sold));

export const mergeTops = (servers, send, k) => {
  const total = new Map();
  servers.forEach((counts) => addAll(total, topOf(counts, send)));
  return topOf(total, k);
};

export const exactTop = (servers, k) => {
  const total = new Map();
  servers.forEach((counts) => addAll(total, [...counts].map(([id, sold]) => ({ id, sold }))));
  return topOf(total, k);
};

// 상품마다 가능한 가장 큰 합계: 받은 값에, 그 상품을 보내지 않은 서버의 마지막 값을 더한다.
export const isCertain = (servers, send, k) => {
  const sent = servers.map((counts) => new Map(topOf(counts, send).map((t) => [t.id, t.sold])));
  const last = servers.map((counts, i) => (counts.size <= send ? 0 : Math.min(...sent[i].values())));
  const top = mergeTops(servers, send, k);
  const chosen = new Set(top.map((t) => t.id));
  const limit = (id) => sent.reduce((sum, list, i) => sum + (list.get(id) ?? last[i]), 0);
  if (!top.length) return true;
  const others = new Set(sent.flatMap((list) => [...list.keys()]).filter((id) => !chosen.has(id)));
  const highest = Math.max(last.reduce((x, y) => x + y, 0), ...[...others].map(limit));
  return top.at(-1).sold > highest;
};

// i번째 상품의 인기는 1 / (i + 50)에 비례한다. route가 주문을 받을 서버를 정한다.
export const sales = ({ products, orders, servers, seed, route }) => {
  const random = mulberry32(seed);
  const steps = [];
  let sum = 0;
  for (let i = 0; i < products; i += 1) steps.push((sum += 1 / (i + 50)));
  const pick = () => {
    const at = random() * sum;
    let low = 0;
    let high = products - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (steps[mid] < at) low = mid + 1;
      else high = mid;
    }
    return low + 1;
  };
  const counts = Array.from({ length: servers }, () => new Map());
  for (let i = 0; i < orders; i += 1) {
    const id = pick();
    const mine = counts[route(id, random, servers)];
    mine.set(id, (mine.get(id) ?? 0) + 1);
  }
  return counts;
};

export const ROUTES = {
  anywhere: (id, random, servers) => Math.floor(random() * servers),
  // 상품마다 주문이 몰리는 서버가 하나 있다: 70%는 그 서버로, 나머지는 아무 데나 간다.
  leaning: (id, random, servers) => (random() < 0.7 ? id % servers : Math.floor(random() * servers)),
  byProduct: (id, random, servers) => id % servers,
};

const judgeTop = (top, servers, k) => JSON.stringify(top) === JSON.stringify(exactTop(servers, k));

export const judge = (servers, send, k) => {
  const truth = exactTop(servers, k);
  const merged = mergeTops(servers, send, k);
  const real = new Map(truth.map((t) => [t.id, t.sold]));
  return {
    missing: truth.length - merged.filter((m) => real.has(m.id)).length,
    wrongCount: merged.filter((m) => real.has(m.id) && real.get(m.id) !== m.sold).length,
    certain: isCertain(servers, send, k),
  };
};

// 두 번에 나눠 묻는다. 먼저 아무도 보내지 않은 상품이 들 수 없을 때까지 목록을 늘리고,
// 아직 들 수 있는 상품은 모든 서버에 실제 값을 물어 다시 순위를 매긴다.
export const askAgain = (servers, first, k) => {
  let send = first;
  while (true) {
    const lists = servers.map((counts) => new Map(topOf(counts, send).map((t) => [t.id, t.sold])));
    const last = servers.map((counts, i) => (counts.size <= send ? 0 : Math.min(...lists[i].values())));
    const kth = mergeTops(servers, send, k).at(-1)?.sold ?? 0;
    const unseen = last.reduce((a, b) => a + b, 0);
    if (unseen === 0 || unseen < kth) return finish(servers, lists, last, kth, { send, k });
    send *= 2;
  }
};

const finish = (servers, lists, last, kth, { send, k }) => {
  const ids = [...new Set(lists.flatMap((list) => [...list.keys()]))];
  const limit = (id) => lists.reduce((sum, list, i) => sum + (list.get(id) ?? last[i]), 0);
  const asked = ids.filter((id) => limit(id) >= kth);
  const exact = new Map(asked.map((id) => [id, servers.reduce((sum, counts) => sum + (counts.get(id) ?? 0), 0)]));
  return { send, asked: asked.length, top: topOf(exact, k) };
};

if (process.argv[1] === import.meta.filename) {
  for (const seed of [1, 2, 3, 4, 5]) {
    for (const [name, route] of Object.entries(ROUTES)) {
      const servers = sales({ products: 20_000, orders: 400_000, servers: 4, seed, route });
      const out = [100, 160, 400, 1000].map((send) => `${send}:${JSON.stringify(judge(servers, send, 100))}`);
      const { send, asked, top } = askAgain(servers, 100, 100);
      console.log(seed, name, out.join(' '), '되묻기', send, asked, judgeTop(top, servers, 100));
    }
  }
}
