// 두 표를 다시 계산하고, 원고의 점수 코드가 표와 같은 값을 내는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { GRADES, RANKS, score, T1, T2 } from './scenes.mjs';

const book = openChapter('search/11-quality');

test('표: 세 순위의 점수', async () => assert.deepEqual(book.experimentRows(0), await T1()));
test('표: 뽑은 수와 반대로 고른 비율', async () => assert.deepEqual(book.experimentRows(1), await T2()));

test('원고의 코드: nDCG가 표와 같고, 맞는 것이 없으면 내지 않는다', async () => {
  const { ndcg } = await book.evaluate('순서까지 재는 점수', {}, ['ndcg']);
  for (const ids of Object.values(RANKS)) {
    const value = ndcg(ids.map((id) => GRADES[id]), Object.values(GRADES), 5);
    assert.ok(Math.abs(value - score(ids).ndcg) < 1e-12);
  }
  assert.equal(ndcg([3, 3, 1, 1, 0], Object.values(GRADES), 5), 1);
  assert.equal(ndcg([0, 0], [0, 0, 0]), null);
});

test('원고의 코드: 우연일 만큼을 함께 낸다', async () => {
  const { compare } = await book.evaluate('차이와 우연일 만큼을 함께 내기', {}, ['compare']);
  const sure = compare([0.5, 0.4, 0.3, 0.6], [0.6, 0.51, 0.4, 0.69]);
  assert.ok(Math.abs(sure.mean - 0.1) < 1e-9 && sure.low > 0);
  const unsure = compare([0.5, 0.4, 0.3, 0.6], [0.9, 0.1, 0.5, 0.5]);
  assert.ok(unsure.low < 0 && unsure.high > 0);
});

test('원고의 코드: 맞는 상품이 없는 검색어는 빼고, 등급이 없으면 0으로 친다', async () => {
  const { compare } = await book.evaluate('차이와 우연일 만큼을 함께 내기', {}, ['compare']);
  assert.deepEqual(compare([0.5, null, 0.4, 0.3], [0.6, null, 0.6, 0.6]), compare([0.5, 0.4, 0.3], [0.6, 0.6, 0.6]));
  const { ndcg } = await book.evaluate('순서까지 재는 점수', {}, ['ndcg']);
  assert.equal(ndcg([undefined, 3], [3, 0]), ndcg([0, 3], [3, 0]));
});
