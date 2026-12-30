// 표를 다시 얻고, 네 짝의 판정이 실제 결과와 같은지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { amountOf, CHANGES, deploy, full, PLANS, T1, T2, works } from './scenes.mjs';

const book = openChapter('service-evolution/08-versioning');
test('표: 바꾼 것마다 섞인 두 짝', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 배포하는 차례마다 실패한 이벤트', () => assert.deepEqual(book.experimentRows(1), T2()));
test('배포가 끝난 짝은 모두 맞는다', () => {
  for (const change of Object.values(CHANGES).map(full)) {
    assert.ok(works(change.oldSend, change.oldRead) && works(change.newSend, change.newRead));
  }
});
test('두 이름을 함께 읽으면 0원도 그대로 읽는다', () => {
  assert.deepEqual([{ amount: 5 }, { price: { value: 7 } }, { amount: 5, price: { value: 0 } }].map(amountOf), [5, 7, 0]);
  const { error, wrong } = deploy(PLANS['세 걸음, 사이마다 10분을 기다림']);
  assert.equal(error + wrong, 0);
});
