// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { hedged, independent, together } from './screen.mjs';

const book = openChapter('capacity/04-fan-out');
const { slowScreens, eachNeeds } = await book.evaluate('하위 호출의 수와 느린 화면의 비율', {}, ['slowScreens', 'eachNeeds']);
const { within, screen } = await book.evaluate('한도까지만 기다리고 대신할 값 쓰기', {}, ['within', 'screen']);
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));
const percent = (ratio, digits = 1) => `${(ratio * 100).toFixed(digits)}%`;

test('표: 부르는 수마다 느린 화면', () => {
  for (const [calls, ...cells] of book.experimentRows(0)) {
    const count = number(calls);
    assert.deepEqual(cells, [slowScreens(count, 0.01), independent(count).slow, together(count).slow].map((one) => percent(one)));
  }
});

test('표: 한 번 더 묻기', () => {
  for (const [name, once, again, extra] of book.experimentRows(1)) {
    const calls = number(name);
    const shared = name.includes('함께');
    const result = hedged(calls, { shared });
    assert.equal(once, percent((shared ? together : independent)(calls).slow));
    assert.equal(again, percent(result.slow, shared ? 1 : 2));
    assert.equal(extra, percent(result.extra));
  }
});

test('글에서 셈한 값', () => {
  assert.equal(eachNeeds(10, 0.99).toFixed(3), '0.999');
  assert.equal(Math.round(slowScreens(50, 0.01) * 100), 39);
  assert.equal(Math.round(slowScreens(20, 0.01) * 100), 18);
  assert.equal(Math.round(slowScreens(2, 0.01) * 100), 2);
  assert.equal(Math.round(slowScreens(30, 0.01) * 100), 26);
});

test('늦은 추천은 비우고 나머지는 그대로 보낸다', async () => {
  const after = (ms, value) => () => new Promise((done) => { setTimeout(done, ms, value).unref(); });
  const api = { price: after(5, 1000), stock: after(5, 3), picks: after(5000, ['x']) };
  assert.deepEqual(await screen(api), { price: 1000, stock: 3, picks: [] });
  assert.deepEqual((await screen({ ...api, picks: after(1, ['x']) })).picks, ['x']);
  const broken = async () => { throw new Error('추천 오류'); };
  assert.deepEqual((await screen({ ...api, picks: broken })).picks, []);
  await assert.rejects(screen({ ...api, stock: broken }), /추천 오류/);
  assert.equal(await within(1000, async () => 'fast', 'late'), 'fast');
});
