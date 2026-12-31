// 두 표를 OpenSearch에서 다시 얻고, 원고의 코드를 그대로 실행한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { prepare, T1, T2 } from './scenes.mjs';

const book = openChapter('search/06-sync');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-sync' }); await prepare(search); });
after(() => search?.stop());

test('표: 늦게 온 옛 변경', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));
test('표: 묶음의 일부 실패', async () => assert.deepEqual(book.experimentRows(1), await T2(search)));

const send = async (products) => {
  const { toLines } = await book.evaluate('원본의 버전을 붙여 보내기', {}, ['toLines']);
  return search.raw('POST', '_bulk', toLines('sync', products));
};
const product = (id, version, more = {}) => ({ id, version, name: '셔츠', price: 1000, selling: true, ...more });

test('원고의 코드: 넣은 것, 옛것, 틀린 것을 나눈다', async () => {
  const { sortOut } = await book.evaluate('답을 보고 할 일을 나누기', {}, ['sortOut']);
  await send([product(2, 9)]);
  const products = [product(1, 1), product(2, 8), product(3, 1, { price: '무료' }), product(2, 9)];
  const { status, body } = await send(products);
  assert.deepEqual([status, body.errors], [200, true]);
  const { done, stale, retry, broken } = sortOut(products, body.items);
  assert.deepEqual([done, stale, retry, broken].map((list) => list.map(({ id }) => id)), [[1], [2, 2], [], [3]]);
  const busy = sortOut(products, [429, 503, 200, 400].map((code) => ({ index: { status: code } })));
  assert.deepEqual([busy.retry.length, busy.done.length, busy.broken.length], [2, 1, 1]);
});

test('글: 일부만 고치는 요청은 원본의 버전을 받지 않는다', async () => {
  const { status } = await search.raw('POST', 'sync/_update/1?version=5&version_type=external', { doc: { price: 5 } });
  assert.equal(status, 400);
});

test('글: 같은 버전으로 다시 보내면 값이 달라도 거절된다', async () => {
  const { body } = await send([product(1, 1, { name: '브랜드 이름이 바뀐 셔츠' })]);
  assert.equal(body.items[0].index.status, 409);
});

test('글: 버전 없이 고쳐 온 문서는 엔진의 숫자보다 작은 새 변경을 거절한다', async () => {
  for (const price of [1000, 2000, 3000]) await search.call('PUT', 'sync/_doc/77', { name: '셔츠', price, selling: true });
  const { body } = await send([product(77, 1, { selling: false })]);
  assert.equal(body.items[0].index.status, 409);
  assert.equal((await search.call('GET', 'sync/_doc/77'))._source.selling, true);
});
