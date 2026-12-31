// 표를 다시 얻고, 원고의 셈이 경계에서도 맞는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { makeLogs, T1, T2, togetherShare } from './scenes.mjs';

const book = openChapter('service-evolution/12-merge-back');
test('표: 서비스 짝마다 함께 움직인 몫', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 합치면 사라지는 배포와 새로 엮이는 배포', () => assert.deepEqual(book.experimentRows(1), T2()));
test('어느 쪽을 바탕으로 세느냐에 따라 몫이 다르다', () => {
  const [few, many] = [[100, 200], [90, 205, 500, 900]];
  assert.equal(togetherShare(few, many, 10), 1);
  assert.equal(togetherShare(many, few, 10), 0.5);
  assert.equal(togetherShare([100], [111], 10), 0);
  assert.equal(togetherShare([], many, 10), 0);
});
test('주문에서 거꾸로 센 몫', () => {
  const { log } = makeLogs().deploys;
  const share = (other) => Math.round(togetherShare(log['주문'], log[other], 60) * 100);
  assert.deepEqual([share('쿠폰'), share('검색')], [43, 36]);
});
