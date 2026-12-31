// 원고의 표를 모형의 결과와 견주고, 원고의 코드를 그대로 돌린다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { FLEETS, open, warmedAt } from './model.mjs';

const book = openChapter('traffic/04-warm-up');
const { makeReady } = await book.evaluate('다 데운 뒤에 준비됐다고 답하기', { AbortController }, ['makeReady']);
const comma = (n) => n.toLocaleString('en');
const seconds = (n) => `${n.toFixed(n < 0.1 ? 2 : 1)}초`;
const rowsOf = (index) => book.experimentRows(index).map((row) => row.slice(1));

test('표: 미리 채운 것과 첫 10초', () => {
  const rows = Object.values(FLEETS).map(open).map(({ reads, late, worst }) => [`${comma(reads)}번`, `${comma(late)}명`, seconds(worst)]);
  assert.deepEqual(rowsOf(0), rows);
});

test('표: 데운 때와 식는 때', () => {
  const almost = 10 - 5 / 60;
  const rows = [{ before: 30 }, { before: 10 }, { before: almost }, { before: almost, spread: 0.2 }, { before: 5 }].map(warmedAt).map(open);
  assert.deepEqual(rowsOf(1), rows.map(({ reads, late }) => [`${comma(reads)}번`, `${comma(late)}명`]));
});

test('원고의 코드: 다 데울 때까지 503, 꼭 필요한 것이 실패하면 끝까지 503', async () => {
  const ran = [];
  const never = () => new Promise(() => {});
  const step = (name, must, fail = false) => ({ name, must, run: async () => { ran.push(name); if (fail) throw new Error(name); } });
  const fine = makeReady([step('상품', true), step('결제', false, true), step('코드', true)], never);
  assert.equal(fine.status(), 503);
  const going = fine.start();
  assert.equal(fine.status(), 503);
  await going;
  assert.deepEqual([fine.status(), fine.missed, ran.splice(0)], [200, ['결제'], ['상품', '결제', '코드']]);
  const broken = makeReady([step('상품', true, true), step('코드', true)], never);
  await broken.start();
  assert.deepEqual([broken.status(), broken.missed, ran], [503, ['상품'], ['상품']]);
});

test('원고의 코드: 답이 없는 단계는 정한 시간 뒤에 넘어가고, 두 번 불러도 한 번만 데운다', async () => {
  const late = async (ms) => { await new Promise((resolve) => { setTimeout(resolve, ms); }); throw new Error('늦음'); };
  let [count, stopped] = [0, false];
  const silent = (signal) => { count += 1; signal.addEventListener('abort', () => { stopped = true; }); return new Promise(() => {}); };
  const optional = makeReady([{ name: '결제', must: false, ms: 5, run: silent }], late);
  await Promise.all([optional.start(), optional.start()]);
  assert.deepEqual([optional.status(), optional.missed, count, stopped], [200, ['결제'], 1, true]);
  const needed = makeReady([{ name: '상품', must: true, ms: 5, run: silent }], late);
  await needed.start();
  assert.equal(needed.status(), 503);
});
