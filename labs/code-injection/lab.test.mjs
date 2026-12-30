// 표를 다시 얻고, 밖에서 받은 시계로 자정의 앞뒤를 바로 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { makeCoupons, T1 } from './scenes.mjs';

const book = openChapter('code-structure/01-injection');
test('표: 하루의 네 시각', () => assert.deepEqual(book.experimentRows(0), T1()));

test('원고의 코드: 자정의 앞뒤와 정해 준 번호', () => {
  let at = new Date('2026-12-30T23:59:59+09:00');
  const coupons = makeCoupons({ now: () => at, newId: () => 'c7' });
  const made = coupons.make();
  assert.deepEqual(made, { id: 'c7', madeAt: at });
  assert.equal(coupons.canUse(made), true);
  at = new Date('2026-12-31T00:00:00+09:00');
  assert.equal(coupons.canUse(made), false);
});
