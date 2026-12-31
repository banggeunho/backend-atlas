// 가까운 것을 그래프로 찾는 방법(HNSW의 맨 아래층)을 작게 만들어, 견준 수와 찾은 비율을 센다.
import { seeded, mean } from '../cap-common/random.mjs';

const COUNT = 5000;
const DIM = 24;
const LINKS = 12;
const BUILD_WIDTH = 60;
const WANT = 10;

const normal = (random) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const unit = (vector) => { const size = Math.hypot(...vector); return vector.map((x) => x / size); };
const far = (a, b) => { let dot = 0; for (let i = 0; i < DIM; i += 1) dot += a[i] * b[i]; return 1 - dot; };
const byGap = (a, b) => a.gap - b.gap;
// 비슷한 상품끼리 모이도록 마흔 무리를 만들고 그 둘레에 흩뿌린다
const makeWorld = () => {
  const random = seeded(13);
  const point = () => Array.from({ length: DIM }, () => normal(random));
  const centers = Array.from({ length: 40 }, point);
  const near = () => { const center = centers[Math.floor(random() * centers.length)]; return unit(point().map((x, i) => x * 0.8 + center[i])); };
  return { items: Array.from({ length: COUNT }, near), queries: Array.from({ length: 200 }, near) };
};
// 가까워지는 이웃을 따라간다. width는 한꺼번에 들고 가는 후보의 수
export const walk = ({ items, links }, target, width) => {
  const start = { id: 0, gap: far(items[0], target) };
  const seen = new Set([0]);
  const open = [start];
  let kept = [start];
  while (open.length > 0) {
    const now = open.shift();
    if (kept.length >= width && now.gap > kept.at(-1).gap) break;
    const fresh = links[now.id].filter((id) => !seen.has(id));
    fresh.forEach((id) => seen.add(id));
    const found = fresh.map((id) => ({ id, gap: far(items[id], target) }));
    kept = [...kept, ...found].sort(byGap).slice(0, width);
    const keptIds = new Set(kept.map(({ id }) => id));
    open.push(...found.filter(({ id }) => keptIds.has(id)));
    open.sort(byGap);
  }
  return { ids: kept.map(({ id }) => id), compared: seen.size };
};
// 이미 고른 이웃보다 나와 더 가까운 것만 골라 여러 방향으로 잇는다
const choose = (items, candidates) => {
  const picked = [];
  for (const one of candidates) {
    if (picked.length === LINKS) break;
    if (picked.every(({ id }) => far(items[id], items[one.id]) > one.gap)) picked.push(one);
  }
  return picked.map(({ id }) => id);
};
export const build = (items) => {
  const graph = { items, links: items.map(() => []) };
  for (let id = 1; id < items.length; id += 1) {
    const withGap = (ids, from) => ids.map((other) => ({ id: other, gap: far(items[other], items[from]) })).sort(byGap);
    graph.links[id] = choose(items, withGap(walk(graph, items[id], BUILD_WIDTH).ids, id));
    for (const other of graph.links[id]) {
      graph.links[other].push(id);
      if (graph.links[other].length > LINKS * 2) graph.links[other] = choose(items, withGap(graph.links[other], other));
    }
  }
  return graph;
};
export const T1 = async () => {
  const { items, queries } = makeWorld();
  const graph = build(items);
  const right = queries.map((query) => items.map((item, id) => ({ id, gap: far(item, query) })).sort(byGap).slice(0, WANT).map(({ id }) => id));
  const row = (width) => {
    const results = queries.map((query) => walk(graph, query, width));
    const share = mean(results.map(({ ids }, i) => ids.slice(0, WANT).filter((id) => right[i].includes(id)).length / WANT));
    return [`후보 ${width}개`, Math.round(mean(results.map(({ compared }) => compared))).toLocaleString('en-US'), `${Math.round(share * 100)}%`];
  };
  return [...[10, 40, 160].map(row), ['모두 견줌', COUNT.toLocaleString('en-US'), '100%']];
};

// 두 검색이 준 순위. 없으면 나오지 않은 것이다
export const LISTS = {
  words: ['비 그림 엽서', '신발 정리대', '방수 신발'],
  meaning: ['방수 신발', '고무 장화', '우산', '신발 정리대'],
};
export const merge = (lists, k = 60) => {
  const scores = new Map();
  lists.forEach((list) => list.forEach((name, i) => scores.set(name, (scores.get(name) ?? 0) + 1 / (k + i + 1))));
  return [...scores].sort((a, b) => b[1] - a[1]).map(([name]) => name);
};
export const T2 = async () => {
  const place = (list, name) => (list.includes(name) ? `${list.indexOf(name) + 1}위` : '없음');
  const merged = merge([LISTS.words, LISTS.meaning]);
  return merged.map((name, i) => [name, place(LISTS.words, name), place(LISTS.meaning, name), `${i + 1}위`]);
};
