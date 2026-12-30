// 표를 다시 얻고, 심은 고장 여섯 가지를 원고의 코드가 모두 맞히는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { ANSWER, blame, clues, narrow, simulate, T1, T2, TRACES } from './scenes.mjs';

const book = openChapter('service-evolution/13-diagnosis');
test('표: 요청의 기록이 가리킨 곳', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 고장마다 남은 기록', () => assert.deepEqual(book.experimentRows(1), T2()));
test('심은 고장 여섯을 모두 맞힌다', () => {
  for (const [fault, answer] of Object.entries(ANSWER)) assert.equal(narrow(clues(simulate(fault))), answer, fault);
});
test('고장이 없으면 아무 경계도 가리키지 않는다', () => assert.equal(narrow(clues(simulate('none'))), '다른 곳'));
test('기록이 없는 서비스는 가리킬 수 없다', () => {
  const [, planted, spans] = TRACES.at(-1);
  assert.notEqual(blame(spans), planted);
});
test('주문마다 센 번호로는 잃은 이벤트의 일부만 보인다', () => {
  const { arriving } = simulate('lost');
  const lost = arriving.filter((event) => event.lost);
  const later = (one) => arriving.some((event) => !event.lost && event.id === one.id && event.version > one.version);
  assert.deepEqual([lost.length, lost.filter(later).length], [12, 3]);
});
test('기다릴 시간을 안 적으면 늦은 곳을 찾지 못한다', () => {
  const [, planted, spans] = TRACES[0];
  assert.equal(blame(spans), planted);
  assert.equal(blame(spans.map(({ limit, ...rest }) => rest)), '주문');
});
