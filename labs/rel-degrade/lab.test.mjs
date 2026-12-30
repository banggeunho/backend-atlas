// 원고의 코드를 모형에서 돌려 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { ALL, openRate, outage } from './model.mjs';

const book = openChapter('reliability/05-degrade');
const { openPage } = await book.evaluate('없어도 되는 칸을 가려 부르기', {}, ['openPage']);
const { canOrder } = await book.evaluate('모를 때 주문을 받을지 정하기', {}, ['canOrder']);
const percent = (rate) => `${(rate * 100).toFixed(1)}%`;
const orders = (n) => `${n.toLocaleString('en-US')}건`;

test('표: 꼭 필요한 곳의 수와 열린 화면', async () => {
  const needs = [ALL, ['상품', '가격']];
  const seen = [];
  for (const need of needs) seen.push([percent(await openRate(openPage, need)), percent(await openRate(openPage, need, ['추천']))]);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen);
});

test('표: 재고를 모를 때 받는 기준과 취소', () => {
  const seen = [() => 'stop', () => 'take', ({ count }) => (count >= 1 ? 'take' : 'stop'), canOrder].map(outage);
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), seen.map(({ taken, cancelled }) => [orders(taken), orders(cancelled)]));
  assert.ok(JSON.stringify(book.chapter).includes(`주문 ${orders(seen[0].asked)}`));
});

test('원고의 코드: 모름은 빈 값과 다르고, 오래된 재고는 믿지 않는다', async () => {
  const fail = async () => { throw new Error('답 없음'); };
  const page = await openPage([{ name: '상품', need: true, load: async () => 'ok' }, { name: '추천', need: false, load: fail }]);
  assert.deepEqual(page, [{ name: '상품', state: 'ok', value: 'ok' }, { name: '추천', state: 'unknown' }]);
  await assert.rejects(openPage([{ name: '상품', need: true, load: fail }]));
  assert.equal(canOrder({ count: 200, at: 0 }, 1, 60_000), 'take');
  assert.equal(canOrder({ count: 200, at: 0 }, 1, 11 * 60_000), 'stop');
  assert.equal(canOrder({ count: 2, at: 0 }, 1, 60_000), 'stop');
  assert.equal(canOrder(undefined, 1, 60_000), 'stop');
  assert.equal(canOrder({ count: 200 }, 1, 60_000), 'stop');
});
