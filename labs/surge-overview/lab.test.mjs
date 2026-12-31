// 원고의 표를 모형과 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { morning } from './model.mjs';

const book = openChapter('traffic/00-overview');
const comma = (n) => n.toLocaleString('en');

test('표: 서버를 늘릴 때와 앞에서 답할 때', () => {
  const days = [{}, { servers: 40_000 }, { gate: true }].map(morning);
  const rows = days.map(({ inTime, gone, last }) => [`${comma(inTime)}명`, `${comma(gone)}개`, last > 1 ? `${Math.round(last)}초` : '바로']);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), rows);
  assert.ok(days[2].outside > 60 && days[2].outside < 90, `대기실에서 ${days[2].outside}초`);
});
