// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { evening, PEAK } from './event.mjs';

const book = openChapter('capacity/13-design-practice');
const { naive, better } = await book.evaluate('설계 하나의 한도를 셈하기', {}, ['naive', 'better']);
const { spread } = await openChapter('capacity/08-headroom').evaluate('영역 하나를 잃어도 버티는 서버 수', {}, ['spread']);
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));
const DESIGN = { servers: 48, dbCpus: 16, edge: 0.6, cache: 0.7 };
const shown = (ms) => (ms > 60_000 ? '1분 넘음' : ms >= 9500 ? `${Math.round(ms / 1000)}초` : `${Math.round(ms)}ms`);

test('표: 설계마다의 결과', () => {
  const designs = [
    { servers: 6, dbCpus: 8 }, { servers: 36, dbCpus: 8 }, { servers: 108, dbCpus: 8 },
    { ...DESIGN, dbCpus: 8 }, DESIGN, { ...DESIGN, lost: 1 / 3 }, { ...DESIGN, servers: 33, lost: 1 / 3 },
  ];
  book.experimentRows(0).forEach(([, done, all, orders], i) => {
    const result = evening(designs[i]);
    assert.deepEqual([number(done), all, orders], [Math.round(result.perSecond), shown(result.p99), shown(result.orderP99)]);
  });
});

test('그림: 더 많이 왔을 때와 캐시가 비었을 때', () => {
  for (const { label, cells } of book.figureOf('예상보다 많이 오면 어디까지 버틸까?').rows) {
    const times = number(label);
    assert.ok(Math.abs(number(cells[0]) - PEAK * times) < 1);
    assert.equal(cells[1].text ?? cells[1], shown(evening({ ...DESIGN, rate: PEAK * times }).p99));
  }
  const both = evening({ ...DESIGN, rate: PEAK * 2, lost: 1 / 3 });
  assert.equal(Math.round(both.p99 / 1000), 22);
  const cold = evening({ ...DESIGN, cache: 0 });
  assert.equal(Math.round(cold.perSecond), 4952);
  assert.equal((cold.p99 / 1000).toFixed(1), '12.6');
});

test('글과 그림에서 셈한 값', () => {
  assert.equal(Math.round(360_000 / 86_400 * 32 * 40), PEAK);
  assert.deepEqual([naive.dbCpus, better.dbCpus, better.appCpus, better.toApp].map((one) => Number(one.toFixed(1))), [44.3, 7.7, 44.3, 2213]);
  assert.equal(Math.ceil(better.appCpus / 0.7 / 2), 32);
  assert.equal(spread(32, 3).all, 48);
  assert.equal(Math.round(8000 / (39 * 8 + 20) * 40), 964);
  assert.equal(Math.round(better.dbCpus / 8 * 100), 96);
  assert.equal(Math.round(better.toDb + 133), 757);
  assert.equal(Math.round(133 * 1.25 / 10), 17);
  const held = 757 * 0.014;
  assert.ok(held + 3 * Math.sqrt(held) < 30);
  assert.equal(Math.round((2080 * 8 + 133 * 20) / 1000), 19);
});
