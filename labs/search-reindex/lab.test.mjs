// 두 표를 OpenSearch에서 다시 얻고, 원고의 코드로 이어서 복사하고 이름을 옮긴다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { prepare, T1, T2 } from './scenes.mjs';

const book = openChapter('search/07-reindex');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-reindex' }); await prepare(search); });
after(() => search?.stop());

test('표: 다시 넣는 동안의 결과', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));
test('표: 넣는 동안 바뀐 상품', async () => assert.deepEqual(book.experimentRows(1), await T2(search)));

test('원고의 코드: 별칭은 한 곳만 가리킨다', async () => {
  const { moveName } = await book.evaluate('별칭을 한 번에 옮기기', {}, ['moveName']);
  await search.call('POST', '_aliases', moveName('products', 'new', 'old'));
  assert.deepEqual(Object.keys(await search.call('GET', '_alias/products')), ['old']);
  // 틀린 출발지를 적으면 더하기도 하지 않는다
  assert.ok((await search.raw('POST', '_aliases', moveName('products', 'new', 'place'))).status >= 400);
  assert.deepEqual(Object.keys(await search.call('GET', '_alias/products')), ['old']);
});

test('원고의 코드: 도중에 꺼져도 이어서 모두 보낸다', async () => {
  const { copyAll } = await book.evaluate('멈춰도 이어서 복사하기', {}, ['copyAll']);
  const rows = Array.from({ length: 1800 }, (_, i) => ({ id: i * 2 + 1 }));
  const sent = new Map();
  let saved;
  let left = 2;
  const parts = {
    readAfter: async (last, size) => rows.filter(({ id }) => id > last).slice(0, size),
    send: async (page) => { page.forEach(({ id }) => sent.set(id, (sent.get(id) ?? 0) + 1)); left -= 1; if (left === 0) throw new Error('꺼짐'); },
    load: async () => saved,
    save: async (last) => { saved = last; },
  };
  await assert.rejects(copyAll(parts), /꺼짐/);
  await copyAll(parts);
  assert.equal(sent.size, 1800);
  assert.equal([...sent.values()].filter((times) => times === 2).length, 500);
});

test('글: _reindex는 새 값과 부딪히면 멈추고, proceed로 두면 나머지를 복사한다', async () => {
  const properties = { price: { type: 'integer' } };
  for (const index of ['from', 'to']) await search.create(index, { properties });
  for (const id of [1, 2, 3]) await search.call('PUT', `from/_doc/${id}?version=1&version_type=external`, { price: 1000 });
  await search.call('PUT', 'to/_doc/1?version=2&version_type=external', { price: 2000 });
  await search.call('POST', 'from,to/_refresh');
  const copy = (more) => search.raw('POST', '_reindex?refresh=true', { source: { index: 'from' }, dest: { index: 'to', version_type: 'external' }, ...more });
  assert.equal((await copy()).status, 409);
  const { status, body } = await copy({ conflicts: 'proceed' });
  assert.equal(status, 200);
  assert.ok(body.version_conflicts >= 1);
  const { hits } = await search.call('POST', 'to/_search', {});
  assert.deepEqual(hits.hits.map(({ _id, _source }) => [_id, _source.price]).sort(), [['1', 2000], ['2', 1000], ['3', 1000]]);
});
