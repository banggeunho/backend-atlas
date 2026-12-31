// 묻는 모양을 바꿔 찾은 수와 첫 상품을 보고, 옵션이 섞이는 것을 본다.
import { makeProducts } from '../search-common/products.mjs';
import { settings } from '../search-common/analysis.mjs';

const option = { color: { type: 'keyword' }, size: { type: 'keyword' } };
export const prepare = async (search) => {
  await search.create('shop', { settings, properties: { name: { type: 'text', analyzer: 'standard' }, kind: { type: 'keyword' }, color: { type: 'keyword' }, price: { type: 'integer' } } });
  await search.load('shop', makeProducts(20_000).map(({ id, name, kind, color, size }) => ({ id, name, kind, color, price: size * 100 })));
  await search.create('options', { properties: { name: { type: 'keyword' }, flat: { properties: option }, nested: { type: 'nested', properties: option } } });
  const shirts = { '빨강 S, 검정 L': [['빨강', 'S'], ['검정', 'L']], '빨강 L, 검정 S': [['빨강', 'L'], ['검정', 'S']], '검정 L': [['검정', 'L']] };
  await search.load('options', Object.entries(shirts).map(([name, list], id) => {
    const options = list.map(([color, size]) => ({ color, size }));
    return { id, name, flat: options, nested: options };
  }));
};
const count = async (search, query) => (await search.call('POST', 'shop/_count', { query })).count;
const n = (value) => value.toLocaleString('en-US');
const words = (query, more = {}) => ({ match: { name: { query, ...more } } });
export const T1 = async (search) => {
  const asks = [
    ['운동화', words('운동화')],
    ['나이키 운동화', words('나이키 운동화')],
    ['나이키 운동화 검정', words('나이키 운동화 검정')],
    ['셋 가운데 둘 이상', words('나이키 운동화 검정', { minimum_should_match: 2 })],
    ['셋 모두', words('나이키 운동화 검정', { operator: 'and' })],
  ];
  const rows = [];
  for (const [label, query] of asks) rows.push([label, n(await count(search, query))]);
  return rows;
};
const RED_L = (path) => [{ term: { [`${path}.color`]: '빨강' } }, { term: { [`${path}.size`]: 'L' } }];
const names = ['빨강 S, 검정 L', '빨강 L, 검정 S', '검정 L'];
export const T2 = async (search) => {
  const flat = await search.ids('options', { query: { bool: { filter: RED_L('flat') } } });
  const nested = await search.ids('options', { query: { nested: { path: 'nested', query: { bool: { filter: RED_L('nested') } } } } });
  return names.map((name, id) => [name, ...[flat, nested].map((ids) => (ids.includes(String(id)) ? '나옴' : '안 나옴'))]);
};
