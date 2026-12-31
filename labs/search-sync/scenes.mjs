// 늦게 온 옛 변경이 새 값을 덮는지, 묶음의 일부만 실패하면 답이 어떤지 본다.
import { setTimeout as sleep } from 'node:timers/promises';

const properties = { name: { type: 'text' }, price: { type: 'integer' }, selling: { type: 'boolean' } };
export const prepare = async (search) => {
  await search.create('sync', { properties });
  await search.create('forgetful', { settings: { 'index.gc_deletes': '500ms' }, properties });
};
const at = (version) => (version ? `?version=${version}&version_type=external` : '');
const selling = { name: '여름 셔츠', price: 9000, selling: true };
const ended = { ...selling, selling: false };

const left = async (search, index, id) => {
  const { status, body } = await search.raw('GET', `${index}/_doc/${id}`);
  if (status === 404) return '없음';
  return body._source.selling ? '팔고 있음' : '판매 끝';
};
const LATE = { 200: '받음', 201: '받음', 409: '거절함' };
// 새 변경(3번)이 먼저 오고 옛 변경(2번)이 늦게 온다
const late = async (search, { index = 'sync', id, versioned, remove, wait = 0 }) => {
  const version = (number) => at(versioned && number);
  await search.call('PUT', `${index}/_doc/${id}${version(1)}`, selling);
  if (remove) await search.call('DELETE', `${index}/_doc/${id}${version(3)}`);
  else await search.call('PUT', `${index}/_doc/${id}${version(3)}`, ended);
  await sleep(wait);
  const { status } = await search.raw('PUT', `${index}/_doc/${id}${version(2)}`, selling);
  return [LATE[status], await left(search, index, id)];
};
export const T1 = async (search) => [
  ['그냥 덮어씀', ...await late(search, { id: 'a' })],
  ['원본의 버전을 함께 보냄', ...await late(search, { id: 'b', versioned: true })],
  ['버전과 함께 지움', ...await late(search, { id: 'c', versioned: true, remove: true })],
  ['지운 기록이 사라진 뒤', ...await late(search, { index: 'forgetful', id: 'd', versioned: true, remove: true, wait: 3000 })],
];

export const sendMixed = async (search) => {
  await search.call('PUT', `sync/_doc/m3${at(7)}`, ended);
  const lines = [['m1', 1, selling], ['m2', 1, { ...selling, price: '만 원' }], ['m3', 6, selling], ['m4', 1, selling]]
    .flatMap(([_id, version, doc]) => [JSON.stringify({ index: { _index: 'sync', _id, version, version_type: 'external' } }), JSON.stringify(doc)]);
  return search.raw('POST', '_bulk', `${lines.join('\n')}\n`);
};
export const T2 = async (search) => {
  const { status, body } = await sendMixed(search);
  const labels = ['새 상품', '가격이 “만 원”', '늦게 온 옛 변경', '또 다른 새 상품'];
  return [['묶음 전체', String(status)], ...body.items.map(({ index }, i) => [labels[i], String(index.status)])];
};
