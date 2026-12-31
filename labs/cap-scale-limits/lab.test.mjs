// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { COUNTS, saturated } from './shop.mjs';

const book = openChapter('capacity/05-scale-limits');
const { DEMAND, limits, counts, first } = await book.evaluate('자원마다의 한도와 가장 먼저 차는 곳', {}, ['DEMAND', 'limits', 'counts', 'first']);
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));
const close = (actual, expected) => assert.ok(Math.abs(actual / expected - 1) < 0.02, `${actual} / ${expected}`);
const busy = (ratio) => {
  assert.ok(ratio <= 1 + 1e-9, `바쁜 정도 ${ratio}`);
  return `${Math.round(ratio * 100)}%`;
};

test('표: 서버 수마다의 처리량과 식의 한도', () => {
  for (const [servers, rate, ...cells] of book.experimentRows(0)) {
    const result = saturated(DEMAND, COUNTS(number(servers)));
    assert.equal(rate, `${Math.round(result.perSecond)}건`);
    assert.deepEqual(cells, Object.values(result.busy).map(busy));
    close(result.perSecond, limits(DEMAND, counts(number(servers)))[0].rate);
  }
  assert.equal(first.name, 'counter');
});

test('표: 하나씩 고쳤을 때', () => {
  const cases = [[{}, {}], [{}, { db: 16 }], [{ db: 5 }, {}], [{ counter: 0 }, {}], [{ counter: 0 }, { db: 16 }], [{ counter: 0, db: 5 }, {}]];
  const names = { counter: '번호표 행', db: 'DB의 CPU', app: '서버의 CPU' };
  book.experimentRows(1).forEach(([, rate, next], i) => {
    const [demand, more] = [{ ...DEMAND, ...cases[i][0] }, { ...counts(12), ...cases[i][1] }];
    const result = saturated(demand, more);
    assert.equal(number(rate), Math.round(result.perSecond));
    assert.equal(next, names[limits(demand, more)[0].name]);
    close(result.perSecond, limits(demand, more)[0].rate);
  });
});

test('글과 그림에서 셈한 값', () => {
  assert.equal(12 * 60_000 * 0.6 / 21_600, 20);
  const gunther = (n, line, talk) => n / (1 + line * (n - 1) + talk * n * (n - 1));
  const rows = book.chapter.sections[1].blocks.find((block) => block.card).card.figure.diagram.rows;
  for (const { label, cells } of rows) {
    const n = number(label);
    assert.deepEqual(cells.map((cell) => number(cell.text ?? cell)), [gunther(n, 0.05, 0), gunther(n, 0.05, 0.001)].map((x) => Number(x.toFixed(1))));
  }
  const best = Array.from({ length: 64 }, (_, i) => i + 1).sort((a, b) => gunther(b, 0.05, 0.001) - gunther(a, 0.05, 0.001))[0];
  assert.equal(best, 31);
});
