// 이름이 똑같은 상품 여덟 개의 점수가 샤드를 나누면 달라지는지 본다.
import { settings } from '../search-common/analysis.mjs';
import { makeProducts } from '../search-common/products.mjs';

const SAME = '바다빛 방수 가방';
const SIZES = [100, 20_000];
const SHARDS = [1, 4];
const names = (count) => [...Array(8).fill(SAME), ...makeProducts(count - 8).map(({ name }) => name)].map((name, id) => ({ id, name, shop: id % 50 }));

export const prepare = async (search) => {
  for (const size of SIZES) {
    for (const shards of SHARDS) {
      await search.create(`p${size}s${shards}`, { settings: { ...settings, number_of_shards: shards }, properties: { name: { type: 'text', analyzer: 'standard' }, shop: { type: 'integer' } } });
      await search.load(`p${size}s${shards}`, names(size));
    }
  }
};
const scores = async (search, index, suffix = '') => {
  const { hits } = await search.call('POST', `${index}/_search${suffix}`, { size: 200, query: { match: { name: '방수 가방' } } });
  const mine = hits.hits.filter(({ _id }) => Number(_id) < 8).map(({ _score }) => _score);
  if (mine.length !== 8) throw new Error(`여덟 개가 모두 나오지 않음: ${mine.length}`);
  return [Math.min(...mine), Math.max(...mine)].map((one) => one.toFixed(2)).join('~');
};
export const T1 = async (search) => {
  const row = async (label, shards, suffix) => [label, ...await Promise.all(SIZES.map((size) => scores(search, `p${size}s${shards}`, suffix)))];
  return [
    await row('샤드 하나', 1),
    await row('샤드 넷', 4),
    await row('샤드 넷, 먼저 모두의 수를 셈', 4, '?search_type=dfs_query_then_fetch'),
  ];
};
// 샤드 하나가 백 번에 한 번 느릴 때, 하나라도 느리면 검색이 느리다
export const slowShare = (shards, slow = 0.01) => 1 - (1 - slow) ** shards;
export const T2 = async () => [1, 4, 8, 32, 64].map((shards) => [String(shards), `${(slowShare(shards) * 100).toFixed(1)}%`]);
export const asked = async (search, suffix = '') => (await search.call('POST', `p20000s4/_search${suffix}`, { size: 0 }))._shards.total;
