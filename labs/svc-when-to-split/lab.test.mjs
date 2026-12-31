// 표를 다시 얻고, 모형이 변경을 잃지 않는지, 원고의 셈이 팀마다의 가운데 값을 주는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { changesOf, MODEL, own, release, T1, waits } from './scenes.mjs';

const book = openChapter('service-evolution/01-when-to-split');
test('표: 배포를 기다린 평균', () => assert.deepEqual(book.experimentRows(0), T1()));
test('모형: 좋은 변경은 모두 나가고, 배포보다 빨리 나가지 않는다', () => {
  const changes = changesOf(6);
  const good = changes.filter((change) => !change.bad).length;
  for (const done of [release(changes, 1), release(changes, Infinity), own(changes)]) {
    assert.equal(done.length, good);
    assert.ok(done.every((change) => change.deployed - change.merged >= MODEL.deploy - 1e-6));
  }
});
test('원고의 셈: 오래 기다린 팀이 먼저 나온다', () => {
  const of = (team, minutes) => minutes.map((m) => ({ team, merged: 10, deployed: 10 + m }));
  assert.deepEqual(waits([...of('알림', [30, 500, 40]), ...of('주문', [90, 80, 100])]), [{ team: '주문', minutes: 90 }, { team: '알림', minutes: 40 }]);
});
