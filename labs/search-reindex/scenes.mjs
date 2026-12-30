// 손님이 찾는 동안 인덱스를 새로 만든다. 옮기는 사이의 결과와, 넣는 동안 바뀐 상품을 본다.
import { settings } from '../search-common/analysis.mjs';
import { makeProducts } from '../search-common/products.mjs';

const mapping = (analyzer) => ({ settings, properties: { name: { type: 'text', analyzer }, price: { type: 'integer' } } });
// 열 개에 하나는 이름을 붙여 쓴 상품이다
const source = (count) => makeProducts(count).map(({ id, brand, kind, name }) => ({ id: id + 1, name: id % 10 === 0 ? `${brand}${kind}` : name, price: 1000, version: 1 }));
const PRODUCTS = 4000;

export const prepare = async (search) => {
  for (const index of ['old', 'place']) {
    await search.create(index, mapping('standard'));
    await search.load(index, source(PRODUCTS));
  }
  await search.call('POST', '_aliases', { actions: [{ add: { index: 'old', alias: 'products' } }] });
};
const look = async (search, index) => {
  const { status, body } = await search.raw('POST', `${index}/_count`, { query: { match: { name: '운동화' } } });
  return status === 200 ? `${body.count.toLocaleString('en-US')}개` : `오류 ${status}`;
};
export const T1 = async (search) => {
  const docs = source(PRODUCTS);
  const seen = [];
  const both = async (label) => seen.push([label, await look(search, 'place'), await look(search, 'products')]);
  await both('시작하기 전');
  await search.drop('place');
  await both('지운 직후');
  for (const index of ['place', 'new']) await search.create(index, mapping('ko'));
  for (const index of ['place', 'new']) await search.load(index, docs.slice(0, PRODUCTS / 2));
  await both('절반 넣음');
  for (const index of ['place', 'new']) await search.load(index, docs.slice(PRODUCTS / 2));
  await both('다 넣음');
  await search.call('POST', '_aliases', { actions: [{ remove: { index: 'old', alias: 'products' } }, { add: { index: 'new', alias: 'products' } }] });
  await both('이름을 옮김');
  return seen;
};

const bulk = async (search, index, products, versioned) => {
  const lines = products.flatMap(({ id, version, ...doc }) => [
    JSON.stringify({ index: { _index: index, _id: String(id), ...(versioned && { version, version_type: 'external' }) } }), JSON.stringify(doc)]);
  await search.call('POST', '_bulk', `${lines.join('\n')}\n`);
};
// 한 쪽을 읽고 넣는 사이에 이미 넣은 쪽, 읽은 쪽, 아직 안 읽은 쪽의 상품이 40개씩 바뀐다
const rebuild = async (search, index, { both, versioned }) => {
  const db = new Map(source(PRODUCTS).map((one) => [one.id, one]));
  await search.create(index, mapping('ko'));
  const change = async (from) => {
    const changed = Array.from({ length: 40 }, (_, i) => db.get(from + i)).filter(Boolean).map((one) => ({ ...one, price: 2000, version: one.version + 1 }));
    changed.forEach((one) => db.set(one.id, one));
    if (both && changed.length > 0) await bulk(search, index, changed, versioned);
  };
  for (let last = 0; last < PRODUCTS; last += 1000) {
    const page = Array.from({ length: 1000 }, (_, i) => db.get(last + 1 + i));
    for (const from of [last - 900, last + 100, last + 1500]) await change(from);
    await bulk(search, index, page, versioned);
  }
  await search.call('POST', `${index}/_refresh`);
  const { hits } = await search.call('POST', `${index}/_search`, { size: PRODUCTS, _source: ['price'] });
  const changed = [...db.values()].filter(({ version }) => version > 1).length;
  return [String(changed), String(hits.hits.filter(({ _id, _source }) => db.get(Number(_id)).price !== _source.price).length)];
};
export const T2 = async (search) => [
  ['옛 인덱스에만 보냄', ...await rebuild(search, 'r1', { both: false, versioned: false })],
  ['양쪽에 보냄', ...await rebuild(search, 'r2', { both: true, versioned: false })],
  ['양쪽에 버전과 함께', ...await rebuild(search, 'r3', { both: true, versioned: true })],
];
