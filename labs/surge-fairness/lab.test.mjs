// 원고의 코드와 표를 모형과 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { lottery, sale } from './model.mjs';

const book = openChapter('traffic/08-fairness');
const rowsOf = (index) => book.experimentRows(index).map((row) => row.slice(1));
const percent = (digits) => (ratio) => `${(100 * ratio).toFixed(digits)}%`;

test('표: 순서를 섞는 시간과 산 비율', () => {
  assert.deepEqual(rowsOf(0), [0, 1, 10, 60].map((window) => sale(window).map(percent(1))));
});

test('표: 한 번만 받는 기준', () => {
  const rows = ['account', 'phone', 'old'].map(lottery);
  assert.deepEqual(rowsOf(1), rows.map(({ each, other }) => [`${(each + 1e-9).toFixed(2)}개`, percent(2)(other)]));
  assert.deepEqual(rows.slice(0, 2).map(({ each }) => Math.round(1000 * each)), [2771, 171]);
});

test('원고의 코드: 씨앗과 명단이 같으면 순서가 같고, 두 번 신청해도 한 번만 센다', async () => {
  const { draw } = await book.evaluate('씨앗으로 순서 정하기', { createHash }, ['draw']);
  const people = Array.from({ length: 1000 }, (_, i) => `손님${i}`);
  const order = draw('s1', people);
  assert.deepEqual(draw('s1', [...people].reverse().concat(people.slice(0, 50))), order);
  assert.equal(order.length, 1000);
  assert.notDeepEqual(draw('s2', people), order);
  const early = order.slice(0, 500).filter((user) => Number(user.slice(2)) < 500).length;
  assert.ok(early > 200 && early < 300, `앞 절반에 먼저 신청한 사람 ${early}명`);
});

test('원고의 코드: 놓친 자리만큼만 다음 순서를 부른다', async () => {
  const { invite } = await book.evaluate('빈자리만큼 다음 순서 부르기', {}, ['invite']);
  const order = ['가', '나', '다', '라', '마'];
  assert.deepEqual(invite(order, new Map(), 3), ['가', '나', '다']);
  const state = new Map([['가', 'paid'], ['나', 'gone'], ['다', 'held']]);
  assert.deepEqual(invite(order, state, 3), ['라']);
  assert.deepEqual(invite(order, state.set('라', 'held'), 3), []);
});
