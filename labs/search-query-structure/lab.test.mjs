// 두 표와 글에 적은 수를 OpenSearch에서 다시 얻는다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { prepare, T1, T2 } from './scenes.mjs';

const book = openChapter('search/05-query-structure');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-query' }); await prepare(search); });
after(() => search?.stop());
const count = async (query) => (await search.call('POST', 'shop/_count', { query })).count;

test('표: 단어를 더할 때 찾은 수', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));
test('표: 옵션의 짝', async () => assert.deepEqual(book.experimentRows(1), await T2(search)));

test('원고의 코드: 조건은 있는 것만 넣고, 점수를 바꾸지 않는다', async () => {
  const { ask } = await book.evaluate('적은 말과 고른 조건을 나눠 묻기', {}, ['ask']);
  assert.equal(await count(ask({ words: '나이키 운동화' })), 1110);
  assert.ok(await count(ask({ words: '나이키 운동화', kind: '운동화', maxPrice: 25_000 })) < 1110);
  const score = async (query) => (await search.call('POST', 'shop/_search', { query, size: 1 })).hits.max_score;
  assert.equal(await score(ask({ words: '나이키 운동화' })), await score(ask({ words: '나이키 운동화', kind: '운동화' })));
});

test('글: should는 filter와 함께 있으면 거르지 않는다', async () => {
  const should = [{ term: { color: '검정' } }];
  assert.equal(await count({ bool: { should } }), 7001);
  assert.equal(await count({ bool: { should, filter: [{ term: { kind: '운동화' } }] } }), 4523);
  assert.equal(await count({ term: { name: '나이키 운동화' } }), 0);
});

test('원고의 코드: 색을 골라도 다른 색의 수가 남는다', async () => {
  const { withColors } = await book.evaluate('고른 색은 센 다음에 거르기', {}, ['withColors']);
  const query = { match: { name: { query: '나이키 운동화', operator: 'and' } } };
  const { hits, aggregations } = await search.call('POST', 'shop/_search', withColors(query, '검정'));
  const colors = Object.fromEntries(aggregations.colors.buckets.map((one) => [one.key, one.doc_count]));
  assert.deepEqual([hits.total.value, colors['검정'], colors['흰색']], [402, 402, 184]);
});

test('원고의 코드: 적은 말이 없으면 거르기만 하고, 0원도 조건이다', async () => {
  const { ask } = await book.evaluate('적은 말과 고른 조건을 나눠 묻기', {}, ['ask']);
  assert.equal(await count(ask({ kind: '운동화' })), 4523);
  assert.equal(await count(ask({ words: '나이키 운동화', maxPrice: 0 })), 0);
});

test('글: nested 칸을 옛 방식대로 물으면 0건이다', async () => {
  assert.deepEqual(await search.ids('options', { query: { term: { 'nested.color': '빨강' } } }), []);
});
