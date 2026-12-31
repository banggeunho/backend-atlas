// 방어를 하나씩 더한 서버에서 추천을 늦추고 표와 견준다. 가상 시계를 쓰고 컨테이너는 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { runShop } from '../rel-common/shop.mjs';
import { STEPS } from './steps.mjs';

const book = openChapter('reliability/00-overview');
const percent = (rate) => `${Math.round(rate * 100)}%`;

test('표: 방어를 더할 때마다 화면과 주문', async () => {
  const rows = [];
  for (const step of STEPS) {
    const { view, order } = await runShop('slowRecommend', step);
    rows.push([view, order].map(({ during }) => percent(during)));
  }
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), rows);
});

test('본문: 늦게라도 끝난 주문과 추천이 빠진 화면', async () => {
  const bare = await runShop('slowRecommend', STEPS[0]);
  assert.ok(bare.order.list.every(({ value }) => value === '완료'), '모두 처리');
  const last = await runShop('slowRecommend', STEPS.at(-1));
  const isBlank = ({ value }) => value.some(({ state }) => state !== 'ok');
  const blank = last.view.list.filter(isBlank).length / last.view.list.length;
  assert.ok(JSON.stringify(book.chapter).includes(`상품 화면의 ${percent(blank)}에는 추천이 없었습니다`), percent(blank));
});
