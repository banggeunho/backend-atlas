// 표를 다시 얻고, 계획의 조건을 하나씩 지우면 그 실수를 놓치는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { decide, MISTAKES, PLAN, run, T1 } from './scenes.mjs';

const book = openChapter('service-evolution/14-design-practice');
test('표: 두 계획에 심은 실수 여섯', () => assert.deepEqual(book.experimentRows(0), T1()));
test('조건을 적은 계획은 실수를 모두 지우기 전에 잡는다', () => {
  for (const mistake of Object.keys(MISTAKES).filter((key) => key !== 'none')) {
    const { hurt, caught } = run(mistake, true);
    assert.notEqual(caught, '-', mistake);
    assert.ok(hurt <= run(mistake, false).hurt, mistake);
  }
});
test('조건을 모두 빼면 실수를 잡지 못한다', () => {
  const kept = PLAN.map(({ ok }) => ok);
  PLAN.forEach((step) => { step.ok = () => true; });
  assert.ok(run('back', true).hurt > 0);
  assert.ok(run('direct', true).hurt > 0);
  PLAN.forEach((step, i) => { step.ok = kept[i]; });
});
test('피해가 보이면 날이 차기 전에도 돌아간다', () => {
  assert.equal(decide(PLAN[3], { day: 1, harmed: 1 }), '돌아간다');
  assert.equal(decide(PLAN[0], { day: 1, harmed: 0 }), '기다린다');
  assert.equal(decide(PLAN[0], { day: 7, harmed: 0, direct: 1 }), '멈춘다');
  assert.equal(decide(PLAN[0], { day: 7, harmed: 0, direct: 0 }), '나아간다');
});
test('쓰기를 넘긴 뒤에도 월말을 지나고 차이가 없어야 지운다', () => {
  const calm = { day: 14, harmed: 0, unknown: 0, monthEnds: 1 };
  assert.equal(decide(PLAN[4], calm), '나아간다');
  assert.equal(decide(PLAN[4], { ...calm, monthEnds: 0 }), '멈춘다');
  assert.equal(decide(PLAN[4], { ...calm, unknown: 7 }), '멈춘다');
});
