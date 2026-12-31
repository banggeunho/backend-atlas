// 두 표를 다시 얻고, 확인한 코드가 모르는 칸을 떼고 틀린 자리를 모두 말하는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { checked, GOOD, T1, T2 } from './scenes.mjs';

const book = openChapter('code-structure/08-runtime-types');
test('표: 문서와 다른 답', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 컴파일러 설정', () => assert.deepEqual(book.experimentRows(1), T2()));

test('원고의 코드: 아는 칸만 남기고 틀린 자리를 모두 적는다', () => {
  assert.deepEqual(checked.read(JSON.stringify({ ...GOOD, color: 'red' })), GOOD);
  assert.throws(() => checked.read(JSON.stringify({ ...GOOD, price: -1, tags: [1] })), { message: '상품의 답이 다름: price, tags.0' });
  assert.throws(() => checked.read(JSON.stringify({ ...GOOD, price: 0.5 })), /price/);
  for (const whole of ['null', '[]']) assert.throws(() => checked.read(whole), { message: '상품의 답이 다름: 답 전체' });
});
