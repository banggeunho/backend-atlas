// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { QUIET_WEEK, ringing, START, TROUBLES } from './minutes.mjs';

const book = openChapter('observability/09-alarm-timing');
const { judge } = await book.evaluate('경보가 하는 판단', {}, ['judge']);
const SETTINGS = [
  { period: 1, need: 1, of: 1 }, { period: 1, need: 1, of: 1, least: 20 }, { period: 1, need: 5, of: 5 }, { period: 1, need: 3, of: 5 }, { period: 5, need: 3, of: 3 },
  { period: 1, need: 3, of: 5, least: 20, heartbeat: true },
];

test('표: 설정마다 울린 때와 헛울림', () => {
  const rows = SETTINGS.map((setting) => {
    const cells = Object.entries(TROUBLES).map(([name, list]) => {
      const rings = ringing(judge, list, setting).filter((at) => at >= START);
      if (!rings.length) return '안 울림';
      return `${rings[0] - START + 1}분${name === 'blinking' ? `, ${rings.length}번 울림` : ''}`;
    });
    const week = ringing(judge, QUIET_WEEK, setting).length;
    return [...cells, week ? `헛울림 ${week}번` : '없음'];
  });
  assert.deepEqual(book.experimentRows(0).map(([, ...rest]) => rest), rows);
});

test('일주일의 헛울림은 모두 새벽이다', () => {
  assert.ok(ringing(judge, QUIET_WEEK, SETTINGS[0]).every((at) => at % 1440 < 360));
});

test('판단이 문서의 예와 같다', () => {
  const [o, x, _] = [false, true, null];
  const three = (points, need, blank) => judge(points, { need, of: 3, blank });
  // CloudWatch 문서의 표: 3번 중 3번
  assert.deepEqual([[o, _, x, _, x], [o, _, _, _, _], [_, _, _, _, _], [o, x, x, _, x]].map((row) => [three(row, 3, true), three(row, 3, false)]),
    [[false, false], [false, false], [true, false], [true, true]]);
  // 3번 중 2번
  assert.deepEqual([[o, _, x, _, x], [o, o, x, o, x], [o, _, x, _, _]].map((row) => [three(row, 2, true), three(row, 2, false)]),
    [[true, true], [true, true], [true, false]]);
});
