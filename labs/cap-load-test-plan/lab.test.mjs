// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { rehearse, soak, stairs } from './rehearsal.mjs';

const book = openChapter('capacity/10-load-test-plan');
const { next } = await book.evaluate('어제의 비율대로 경로 고르기', {}, ['next']);
const { knee } = await book.evaluate('견딘 마지막 단계 찾기', {}, ['knee']);
const whole = (value) => Math.round(value).toLocaleString('en-US');

test('표: 부르는 상품마다의 캐시와 DB', () => {
  const rows = book.experimentRows(0);
  ['one', 'few', 'popular', 'even'].forEach((keys, i) => {
    const { hit, perSecond } = rehearse(keys);
    assert.equal(rows[i][1], `${(hit * 100).toFixed(1)}%`);
    assert.equal(rows[i][2], perSecond < 1 ? '거의 없음' : `초당 ${whole(perSecond)}건`);
    assert.equal(rows[i][3], perSecond < 200 ? '통과' : '줄이 계속 길어짐');
  });
  assert.equal(Math.round(rehearse('popular').p99 / 1000), 78);
  assert.ok(rehearse('few').p99 <= 1);
});

test('표: 한 단계씩 올리기와 꺾이는 점', () => {
  const steps = stairs([100, 200, 300, 400, 450, 500, 550]);
  assert.deepEqual(book.experimentRows(1), steps.map(({ rate, came, perSecond, p50, p99 }) =>
    [`초당 ${rate}건`, `초당 ${whole(came)}건`, `초당 ${whole(perSecond)}건`, `${whole(p50)}ms`, `${whole(p99)}ms`]));
  assert.equal(knee(steps, { p99: 150, failed: 0.001 }), 450);
  assert.equal(knee(steps.slice(0, 3), { p99: 150, failed: 0.001 }), null);
  const refused = steps.map((one) => ({ ...one, p99: 1, failed: one.rate >= 300 ? 1 : 0 }));
  assert.equal(knee(refused, { p99: 150, failed: 0.001 }), 200); // 빨리 실패해도 통과하지 못한다
  assert.equal(knee(steps, { p99: 50, failed: 0.001 }), 0);
});

test('그림: 연결이 샐 때', () => {
  const minutes = soak(27);
  for (const { label, cells } of book.figureOf('연결이 하나씩 새면 언제 알게 될까?').rows) {
    const { left, p99 } = minutes[Number.parseInt(label, 10) || 0];
    const text = p99 >= 10_000 ? `${Math.round(p99 / 1000)}초` : p99 >= 1000 ? `${(p99 / 1000).toFixed(1)}초` : `${Math.round(p99)}ms`;
    assert.deepEqual(cells.map((cell) => cell.text ?? cell), [`${left}개`, text]);
  }
  assert.equal(minutes[5].left, 17);
});

test('어제의 비율대로 고른다', () => {
  const random = seeded(1);
  const counts = {};
  for (let i = 0; i < 100_000; i += 1) { const path = next(random); counts[path] = (counts[path] ?? 0) + 1; }
  assert.ok(Math.abs(counts.list / 1000 - 52) < 1 && Math.abs(counts.export / 1000 - 0.5) < 0.1);
});
