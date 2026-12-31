// 두 표를 다시 계산하고, 원고의 코드가 자리의 힘을 빼는지와 엔진이 받는 쿼리인지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { seen, T1, T2 } from './scenes.mjs';

const book = openChapter('search/14-clicks');

test('표: 자리마다 눌린 비율', async () => assert.deepEqual(book.experimentRows(0), await T1()));
test('표: 기준마다 30일 뒤의 순위', async () => assert.deepEqual(book.experimentRows(1), await T2()));

test('원고의 코드: 자리가 달라도 같은 비율이고, 적게 본 것은 믿지 않는다', async () => {
  const { fairRate } = await book.evaluate('본 사람으로 나누기', {}, ['fairRate']);
  const seenAt = Array.from({ length: 10 }, (_, place) => seen(place));
  const top = fairRate([{ place: 0, shown: 100_000, clicks: 20_000 }], seenAt);
  const low = fairRate([{ place: 9, shown: 100_000, clicks: 2000 }], seenAt);
  assert.ok(Math.abs(top - 0.2) < 0.001 && Math.abs(low - 0.2) < 0.001);
  assert.ok(fairRate([{ place: 0, shown: 3, clicks: 3 }], seenAt) < 0.2);
});

test('원고의 코드: 많이 팔려도 더하는 몫에 한도가 있다', async () => {
  const { withPopularity } = await book.evaluate('인기를 한도 안에서 더하기', {}, ['withPopularity']);
  const search = await startSearch({ name: 'node-pg-search-clicks' });
  try {
    await search.create('shop', { properties: { name: { type: 'text' }, sold30d: { type: 'integer' } } });
    await search.load('shop', [0, 9, 10_000_000].map((sold30d, id) => ({ id, name: '방수 가방', sold30d })).concat({ id: 3, name: '방수 가방' }));
    const { hits } = await search.call('POST', 'shop/_search', { query: withPopularity({ constant_score: { filter: { match: { name: '가방' } } } }) });
    const scores = Object.fromEntries(hits.hits.map(({ _id, _score }) => [_id, _score]));
    [1, 1.2, 2, 1].forEach((score, id) => assert.ok(Math.abs(scores[id] - score) < 0.001, `${id}: ${scores[id]}`));
  } finally {
    search.stop();
  }
});
