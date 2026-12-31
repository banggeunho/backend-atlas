// 두 표를 OpenSearch에서 다시 얻고, 원고의 코드로 끝까지 이어서 읽는다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { COUNT, docs, prepare, T1, T2 } from './scenes.mjs';

const book = openChapter('search/09-deep-pages');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-pages' }); await prepare(search); });
after(() => search?.stop());

test('표: 뒤쪽을 열 때', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));
test('표: 상점의 수', async () => assert.deepEqual(book.experimentRows(1), await T2(search)));

test('원고의 코드: 끝까지 이어 읽으면 빠짐도 겹침도 없다', async () => {
  const { nextPage, afterOf } = await book.evaluate('그다음 쪽을 묻기', {}, ['nextPage', 'afterOf']);
  const query = { range: { price: { lt: 3000 } } };
  const seen = [];
  let last = null;
  do {
    const { hits } = await search.call('POST', 'pages/_search', nextPage(query, last));
    seen.push(...hits.hits.map(({ _id }) => _id));
    last = afterOf(hits.hits);
  } while (last);
  const right = docs().filter(({ price }) => price < 3000).sort((a, b) => a.price - b.price || a.number - b.number);
  assert.ok(right.length > 500 && right.length < COUNT);
  assert.deepEqual(seen, right.map(({ id }) => String(id)));
});

test('원고의 코드: 넉넉히 모으면 틀릴 만큼이 줄어든다', async () => {
  const { topShops } = await book.evaluate('샤드마다 넉넉히 모으기', {}, ['topShops']);
  const errors = async (body) => (await search.call('POST', 'pages/_search', body)).aggregations.shops;
  const few = structuredClone(topShops);
  few.aggs.shops.terms.shard_size = 5;
  assert.ok((await errors(few)).doc_count_error_upper_bound > (await errors(topShops)).doc_count_error_upper_bound);
  assert.ok((await errors(topShops)).buckets.every((one) => one.doc_count_error_upper_bound === 0));
});

test('글: 오류의 글이 Result window is too large이다', async () => {
  const { body } = await search.raw('POST', 'pages/_search', { from: 10_000, size: 20 });
  assert.match(JSON.stringify(body), /Result window is too large/);
});
