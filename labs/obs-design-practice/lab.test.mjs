// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { ALL, drill } from './drill.mjs';

const book = openChapter('observability/13-design-practice');

test('표: 기록을 하나 빼면 모르는 고장이 생긴다', () => {
  const rows = [null, 'metrics', 'lines', 'waits', 'alive'].map((gone) => {
    const { noticed, solved } = drill(gone ? { ...ALL, [gone]: false } : ALL);
    return [`${noticed}가지`, `${solved}가지`];
  });
  assert.deepEqual(book.experimentRows(0).map(([, ...rest]) => rest), rows);
});

test('답할 칸이 빠진 질문을 찾는다', async () => {
  const { unanswered } = await book.evaluate('답할 칸이 있는지 시험으로 지키기', {}, ['unanswered']);
  const line = { orderId: 4127, status: 200, errorCode: null, server: 'o1', ms: 90, poolWaitMs: 0, dbMs: 20, couponMs: 30, traceId: 'a' };
  assert.deepEqual(unanswered(line), [['어느 서버인가', ['couponServer']]]);
  assert.deepEqual(unanswered({ ...line, couponServer: 'c1' }), []);
  // 칸은 있어도 값이 비었으면 답할 수 없다.
  assert.deepEqual(unanswered({ ...line, couponServer: undefined }), [['어느 서버인가', ['couponServer']]]);
  assert.deepEqual(unanswered({ ...line, couponServer: 'c1', status: 500 }), [['주문 하나의 결과', ['errorCode']]]);
  assert.deepEqual(unanswered({ ...line, couponServer: 'c1', status: 500, errorCode: 'BANK_REJECT' }), []);
});

test('표: 요청이 늘 때의 하루 양', () => {
  assert.deepEqual([20, 2000].map((n) => (n * 86_400 * 309) / 1e9).map((gb) => (gb < 1 ? gb.toFixed(1) : gb.toFixed(0))), ['0.5', '53']);
});
