// 샤드마다 다른 점수를 OpenSearch에서 다시 얻고, 확률 계산과 원고의 코드를 확인한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { asked, prepare, T1, T2 } from './scenes.mjs';

const book = openChapter('search/08-shards');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-shards' }); await prepare(search); });
after(() => search?.stop());

test('표: 하나라도 느릴 비율', async () => assert.deepEqual(book.experimentRows(0), await T2()));
test('표: 이름이 같은 상품의 점수', async () => assert.deepEqual(book.experimentRows(1), await T1(search)));

test('글: 모든 샤드에 묻고, 라우팅을 주면 하나에만 묻는다', async () => {
  assert.equal(await asked(search), 4);
  assert.equal(await asked(search, '?routing=7'), 1);
});

test('원고의 코드: 200만 개에 2KiB면 세 배로 늘어도 샤드는 하나다', async () => {
  const { planShards } = await book.evaluate('처음 샤드 수를 어림하기', {}, ['planShards']);
  assert.equal(planShards({ products: 2_000_000, bytesEach: 2048, grow: 3 }), 1);
  assert.ok((2_000_000 * 2048 * 1.1 * 3) / 1024 ** 3 < 13);
  assert.equal(planShards({ products: 100_000_000, bytesEach: 2048, grow: 1 }), 7);
});

test('원고의 코드: 손님마다 정한 글자를 엔진이 받는다', async () => {
  const { searchPath } = await book.evaluate('같은 손님은 같은 곳에 묻기', {}, ['searchPath']);
  const { hits } = await search.call('POST', searchPath('p100s4', 'a&b 7'), { query: { match: { name: '방수' } } });
  assert.ok(hits.total.value >= 8);
});

test('글: 라우팅을 한 번 빠뜨리면 같은 상품이 두 샤드에 남는다', async () => {
  const copies = async () => (await search.call('POST', 'routed/_search', { query: { ids: { values: ['1'] } } })).hits.total.value;
  await search.create('routed', { settings: { number_of_shards: 4 }, properties: { price: { type: 'integer' } } });
  for (const shop of ['a', 'b', 'c', 'd', 'e', 'f']) await search.call('PUT', `routed/_doc/1?routing=${shop}&refresh=true`, { price: 1 });
  assert.ok(await copies() > 1);
});
