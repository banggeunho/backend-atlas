import { leastOutstanding, limited, roundRobin, simulate } from './balance.mjs';
import { createCache } from './cache.mjs';
import { PAGES, createCatalog } from './catalog.mjs';
import { createRandom } from './random.mjs';
import { startEdge, startOrigin } from './servers.mjs';

const print = (rows) => rows.forEach((row) => console.log(row.join('\t')));

const CHANGED = 63;
const INVALIDATIONS = [
  ['상세 주소만', [`/products/${CHANGED}`]],
  ['정확한 주소', PAGES.filter(({ products }) => products.includes(CHANGED)).map(({ path }) => path)],
  ['와일드카드', [`/products/${CHANGED}`, '/categories/*', '/events/*', '/best']],
  ['전부', ['/*']],
  ['상품 태그', [`#product:${CHANGED}`]],
  ['상품+목록 태그', [`#product:${CHANGED}`, '#list:best']],
];

const readAll = async (url) => {
  const bodies = [];
  for (const { path } of PAGES) bodies.push(await (await fetch(url + path)).text());
  return bodies;
};

const changePrice = async ([name, items]) => {
  const catalog = createCatalog();
  const cache = createCache();
  const origin = await startOrigin(catalog);
  const edge = await startEdge(origin.url, cache);
  await readAll(edge.url);
  const before = origin.requests();
  catalog.change(CHANGED, 8_000);
  cache.invalidate(items);
  const bodies = await readAll(edge.url);
  const stale = PAGES.filter((page, i) => bodies[i] !== catalog.render(page)).length;
  [edge, origin].forEach((server) => server.close());
  return [name, items.length, origin.requests() - before, stale];
};

const tags = async () => {
  const rows = [];
  for (const invalidation of INVALIDATIONS) rows.push(await changePrice(invalidation));
  print([['지운 방법', '항목', '오리진 요청', '옛 가격'], ...rows]);
};

const SEEDS = [1, 2, 3, 4, 5];
const REQUESTS = 10_000;
const MEAN_GAP_MS = 700;
const LIGHT_MS = 1_000;
const HEAVY_MS = 3_000;
const HEAVY_SHARE = 0.2;

const createRequests = (seed) => {
  const next = createRandom(seed);
  let at = 0;
  return Array.from({ length: REQUESTS }, () => {
    at += -Math.log(1 - next()) * MEAN_GAP_MS;
    return { at, work: next() < HEAVY_SHARE ? HEAVY_MS : LIGHT_MS };
  });
};

const percentile = (values, p) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1];
const spread = (values, digits, unit) => {
  const [min, max] = [Math.min(...values), Math.max(...values)].map((value) => value.toFixed(digits));
  return min === max ? `${min}${unit}` : `${min}~${max}${unit}`;
};

const measure = (requests, count, createPick) => {
  const results = simulate(requests, count, createPick());
  const accepted = results.filter((result) => !result.rejected);
  return {
    overlap: Math.max(...accepted.map((result) => result.overlap)),
    waited: percentile(accepted.map((result) => result.waited), 0.99) / 1_000,
    rejected: (100 * (results.length - accepted.length)) / results.length,
  };
};

const LIMITS = [
  ['차례로', 4, roundRobin],
  ['적은 곳', 4, leastOutstanding],
  ['상한 1', 4, limited(1)],
  ['적은 곳', 8, leastOutstanding],
  ['상한 1', 8, limited(1)],
];

const limit = () => {
  const load = SEEDS.map(createRequests);
  const rows = LIMITS.map(([name, count, createPick]) => {
    const runs = load.map((requests) => measure(requests, count, createPick));
    const of = (key) => runs.map((run) => run[key]);
    return [name, `${count}대`, spread(of('overlap'), 0, '개'), spread(of('waited'), 1, '초'), spread(of('rejected'), 1, '%')];
  });
  print([['고르는 법', '서버', '동시 최대', '대기 p99', '503'], ...rows]);
};

const scenarios = { tags, limit };
const scenario = scenarios[process.argv[2]];
if (!scenario) throw new Error(`사용법: node lab.mjs ${Object.keys(scenarios).join('|')}`);
await scenario();
