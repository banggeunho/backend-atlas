// 간단한 설계와 이 장의 설계에 여섯 가지 일을 넣는다. 이 장의 설계는 원고의 코드(code)를 그대로 쓴다.
import { settings } from '../search-common/analysis.mjs';

const NAMES = ['나이키 운동화', '여름 셔츠', '방수 가방', '가죽 지갑'];
const plain = { name: { type: 'text' }, price: { type: 'integer' }, selling: { type: 'boolean' } };
const docs = NAMES.map((name, id) => ({ id, name, price: 9000, selling: true }));

export const prepare = async (search, code) => {
  await search.create('simple', { properties: plain });
  await search.create('products_v1', { settings, properties: code.properties });
  await search.call('POST', '_aliases', { actions: [{ add: { index: 'products_v1', alias: 'products' } }] });
  await search.load('simple', docs);
  await search.load('products_v1', docs);
};
const names = async (search, index, query) => {
  const { status, body } = await search.raw('POST', `${index}/_search`, { query });
  return status === 200 ? body.hits.hits.map(({ _source }) => _source.name) : `오류 ${status}`;
};
const simple = (search, typed) => names(search, 'simple', { bool: { must: [{ query_string: { query: typed, default_field: 'name' } }], filter: [{ term: { selling: true } }] } });
const designed = async (search, code, typed) => {
  const words = code.clean(typed);
  if (!words) return '묻지 않음';
  const exact = await names(search, 'products', code.makeQuery(words, 'exact'));
  return exact.length > 0 ? exact : names(search, 'products', code.makeQuery(words, 'loose'));
};
const refresh = (search) => search.call('POST', '_refresh');
const shown = (found, name) => (found.includes(name) ? '다시 나옴' : '안 나옴');

const late = async (search, code) => {
  const shirt = { ...docs[1], selling: true };
  const ended = { ...shirt, selling: false };
  const at = (version) => `?version=${version}&version_type=external`;
  await search.call('PUT', 'products_v1/_doc/1' + at(3), ended);
  await search.raw('PUT', 'products_v1/_doc/1' + at(2), shirt);
  await search.call('PUT', 'simple/_doc/1', ended);
  await search.call('PUT', 'simple/_doc/1', shirt);
  await refresh(search);
  return [shown(await simple(search, '셔츠'), '여름 셔츠'), shown(await designed(search, code, '셔츠'), '여름 셔츠')];
};
const partial = async (search, code) => {
  const products = [{ ...docs[2], version: 5 }, { id: 9, version: 1, name: '새 우산', price: '무료', selling: true }];
  const lines = (index) => products.flatMap(({ id, version, ...doc }) => [JSON.stringify({ index: { _index: index, _id: String(id), version, version_type: 'external' } }), JSON.stringify(doc)]).join('\n') + '\n';
  const first = await search.raw('POST', '_bulk', lines('simple'));
  const second = await search.raw('POST', '_bulk', lines('products_v1'));
  const { broken } = code.sortOut(products, second.body.items);
  return [first.status === 200 ? '모른 채 빠짐' : '알아챔', broken.length === 1 ? '따로 모음' : '모른 채 빠짐'];
};
const rebuild = async (search, code) => {
  await search.drop('simple');
  await search.create('products_v2', { settings, properties: code.properties });
  const during = [await simple(search, '운동화'), await designed(search, code, '운동화')];
  await search.create('simple', { properties: plain });
  await search.load('simple', docs);
  return during.map((found) => (Array.isArray(found) && found.includes('나이키 운동화') ? '그대로 나옴' : found));
};
const stars = async (search, code) => {
  const all = await simple(search, '**');
  return [all.length === NAMES.length ? '모든 상품이 나옴' : String(all), await designed(search, code, '**')];
};
const typo = async (search, code) => [await simple(search, '나이키운동하'), await designed(search, code, '나이키운동하')]
  .map((found) => (found.includes('나이키 운동화') ? '나옴' : `${found.length}건`));
const down = async (search, code) => {
  const dead = async (signal) => (await fetch('http://127.0.0.1:9/products/_search', { signal })).json();
  const bare = await dead().then(() => '나옴', () => '오류 화면');
  const { from } = await code.searchOr(dead, async () => ['많이 찾는 상품']);
  return [bare, from === 'fallback' ? '정해 둔 상품' : '나옴'];
};
export const events = async (search, code) => {
  const rows = [];
  for (const play of [late, partial, rebuild, stars, typo, down]) rows.push(await play(search, code));
  return rows;
};
