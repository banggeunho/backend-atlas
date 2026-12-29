// 원고의 표와 시험 도우미를 그대로 실행해 견준다. 발행기와 네 그룹을 한 번씩 끈다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('kafka/18-design-practice');
let lab;
let seen;
before(async () => {
  lab = await startLab({ name: 'node-kafka-design-practice', memory: 200, heap: 100, appMemory: 160, db: { memory: 140 } });
  seen = await lab.run('kafka-design-practice/scenes.mjs');
});
after(() => { const killed = lab.oomKilled(); lab.stop(); assert.deepEqual(killed, []); });

const wordOf = (n, [less, right, more]) => (n === 0 ? right : n < 0 ? less : more);
const viewOf = ({ stale, regressed }) => {
  if (stale) return '옛 상태로 남음';
  return regressed ? '옛 상태가 보임' : '맞음';
};

const letterOf = ([least, most]) => {
  if (least === 0) return '빠진 고객이 있음';
  return most > 1 ? '두 통 받은 고객이 있음' : '한 통씩';
};

test('표: 같은 고장에서 기본 설계만 네 결과가 모두 맞는다', () => {
  const names = { base: '기본 설계', early: '먼저 커밋', naive: '받는 쪽 대책 없음' };
  const rows = Object.entries(names).map(([id, label]) => {
    const got = seen.results[id];
    return [label, wordOf(got.stock, ['덜 줄어듦', '맞음', '더 줄어듦']), wordOf(got.sales, ['모자람', '맞음', '넘침']), viewOf(got), letterOf(got.letters)];
  });
  assert.deepEqual(rows, book.experimentRows(0));
  Object.values(seen.results).forEach(({ lag, errors }) => assert.deepEqual({ lag, errors }, { lag: 0, errors: 0 }));
});

test('코드: 두 번, 거꾸로 넣는 시험은 대책이 없는 핸들러만 걸러 낸다', () => {
  const all = (value) => ({ stock: value, view: value, sales: value, mail: value });
  assert.deepEqual(seen.checks, { true: all(true), false: all(false) });
});
