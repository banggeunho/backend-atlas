// 점수를 이루는 값을 _explain에서 꺼낸다. 2만 개의 상품 속에 견줄 상품 넷을 섞는다.
import { makeProducts } from '../search-common/products.mjs';
import { settings } from '../search-common/analysis.mjs';

const FOUR = [
  ['a', '아이폰 케이스'],
  ['b', '아이폰 정품 충전기 케이블 거치대 케이스 모음 특가 무료 배송'],
  ['c', '갤럭시 케이스'],
  ['d', '케이스 케이스 케이스 케이스'],
];
export const prepare = async (search) => {
  const crowd = makeProducts(20_000).map(({ id, name }) => ({ id: `n${id}`, name, sold: 1 }));
  await search.create('rank', { settings, properties: { name: { type: 'text', analyzer: 'standard' }, sold: { type: 'integer' } } });
  await search.load('rank', [...crowd, ...FOUR.map(([id, name]) => ({ id, name, sold: { a: 3, b: 900, c: 40, d: 0 }[id] }))]);
  await search.create('repeat', { properties: { name: { type: 'text' } } });
  await search.load('repeat', [1, 2, 5, 20].map((times) => ({ id: times, name: [...Array(times).fill('케이스'), ...Array(20 - times).fill('글')].join(' ') })));
};
const f = (value) => value.toFixed(1);
const scoreOf = async (search, id, word) => (await search.call('POST', `rank/_explain/${id}`, { query: { match: { name: word } } })).explanation?.value ?? 0;
export const T1 = async (search) => {
  const rows = [];
  for (const [id, name] of FOUR) {
    const [phone, cover] = [await scoreOf(search, id, '아이폰'), await scoreOf(search, id, '케이스')];
    rows.push([name, String(name.split(' ').length), f(phone), f(cover), f(phone + cover)]);
  }
  return rows;
};
export const repeated = async (search) => {
  const { hits } = await search.call('POST', 'repeat/_search', { query: { match: { name: '케이스' } } });
  const scores = Object.fromEntries(hits.hits.map((hit) => [hit._id, hit._score]));
  return [2, 5, 20].map((times) => (scores[times] / scores[1]).toFixed(1));
};

// 판 수를 섞는 네 방법. 이름 점수가 가장 높은 상품과 가장 많이 팔린 상품의 차례를 본다.
const words = { match: { name: '아이폰 케이스' } };
const sold = { field: 'sold', missing: 0 };
export const capped = { function_score: { query: words, functions: [{ field_value_factor: { ...sold, modifier: 'ln1p' }, weight: 0.2 }], max_boost: 1.5, boost_mode: 'sum' } };
const WAYS = [
  ['이름 점수만', { query: words }],
  ['판 수를 곱함', { query: { function_score: { query: words, field_value_factor: { ...sold, modifier: 'none' }, boost_mode: 'multiply' } } }],
  ['판 수의 로그를 더함', { query: { function_score: { query: words, field_value_factor: { ...sold, modifier: 'ln1p' }, boost_mode: 'sum' } } }],
  ['로그를 줄이고 끝을 정함', { query: capped }],
];
const short = { a: '아이폰 케이스', b: '아이폰 … 무료 배송', c: '갤럭시 케이스', d: '케이스 네 번' };
export const top = async (search, body) => (await search.ids('rank', { ...body, size: 3 })).map((id) => short[id] ?? '다른 상품');
export const T2 = async (search) => {
  const rows = [];
  for (const [label, body] of WAYS) rows.push([label, ...await top(search, body)]);
  return rows;
};
