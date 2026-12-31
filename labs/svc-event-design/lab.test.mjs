// 표를 다시 얻고, 이벤트의 보기에 글에서 말한 칸이 있는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { settle, T1, T2 } from './scenes.mjs';

const book = openChapter('service-evolution/07-event-design');
test('표: 다시 묻는 이벤트와 값을 담은 이벤트', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 바뀐 만큼과 바뀐 뒤의 값', () => assert.deepEqual(book.experimentRows(1), T2()));
test('모자란 금액은 환불을 두 번 뺀 값이다', () => assert.equal(Math.abs(settle({ lag: 600 }).gap) % 5000, 0));
test('이벤트의 보기에 봉투와 내용이 있다', async () => {
  const { event } = await book.evaluate('결제됐다는 이벤트 하나', {}, ['event']);
  assert.deepEqual(Object.keys(event), ['id', 'type', 'at', 'order', 'seq', 'data']);
  assert.equal(JSON.parse(JSON.stringify(event)).data.amount, 30000);
});
