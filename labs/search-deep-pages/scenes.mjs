// 뒤쪽을 넘길 때의 답과, 샤드마다 위쪽만 모은 집계가 진짜와 얼마나 다른지 본다.
import { seeded } from '../cap-common/random.mjs';

export const COUNT = 20_000;
export const SHARDS = 4;
export const PAGE = 20;
const shopOf = (roll) => `상점 ${Math.floor(400 * roll ** 1.6) + 1}`;

export const docs = () => {
  const next = seeded(9);
  return Array.from({ length: COUNT }, (_, id) => ({ id, number: id, price: 1000 + Math.floor(next() * 500) * 100, shop: shopOf(next()) }));
};
export const prepare = async (search) => {
  const settings = { number_of_shards: SHARDS };
  const properties = { number: { type: 'integer' }, price: { type: 'integer' }, shop: { type: 'keyword' } };
  await search.create('pages', { settings, properties });
  await search.load('pages', docs());
};
export const sort = [{ price: 'asc' }, { number: 'asc' }];
const n = (value) => value.toLocaleString('en-US');
const right = () => docs().sort((a, b) => a.price - b.price || a.number - b.number).map(({ id }) => String(id));

export const T1 = async (search) => {
  const order = right();
  const judge = ({ status, body }, from) => {
    if (status !== 200) return `오류 ${status}`;
    const ids = body.hits.hits.map(({ _id }) => _id);
    return ids.join() === order.slice(from, from + PAGE).join() ? '맞는 20개' : '다른 20개';
  };
  const page = async (number) => {
    const from = (number - 1) * PAGE;
    return [`${number}쪽`, n((from + PAGE) * SHARDS), judge(await search.raw('POST', 'pages/_search', { from, size: PAGE, sort }), from)];
  };
  const rows = [await page(1), await page(100), await page(500), await page(501)];
  const last = await search.call('POST', 'pages/_search', { from: 9980, size: PAGE, sort });
  const next = await search.raw('POST', 'pages/_search', { size: PAGE, sort, search_after: last.hits.hits.at(-1).sort });
  return [...rows, ['501쪽을 이어서', n(PAGE * SHARDS), judge(next, 10_000)]];
};

const top = async (search, shardSize) => (await search.call('POST', 'pages/_search', { size: 0, aggs: { shops: { terms: { field: 'shop', size: 5, shard_size: shardSize } } } })).aggregations.shops;
export const T2 = async (search) => {
  const real = new Map();
  docs().forEach(({ shop }) => real.set(shop, (real.get(shop) ?? 0) + 1));
  const best = [...real].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const [few, many] = [await top(search, 5), await top(search, 100)].map(({ buckets }) => new Map(buckets.map((one) => [one.key, one.doc_count])));
  return best.map(([shop, count]) => [shop, n(count), ...[few, many].map((seen) => (seen.has(shop) ? n(seen.get(shop)) : '빠짐'))]);
};
