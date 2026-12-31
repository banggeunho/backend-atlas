// 두 표를 다시 얻고, 원고의 코드가 없음과 비움을 가르는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('api-contract/07-json');

test('표: 고치는 세 방법', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 적었다가 읽은 값', () => {
  assert.deepEqual(book.experimentRows(1), T2());
  assert.throws(() => JSON.stringify({ a: 1n }), TypeError);
});

test('원고의 코드: 온 칸만 돌려주고, 모르는 칸과 비울 수 없는 칸은 거절한다', async () => {
  const { changes } = await book.evaluate('온 칸만, 허락한 칸만', { Error }, ['changes']);
  assert.deepEqual(changes({ name: '김영희' }), { name: '김영희' });
  assert.deepEqual(changes({ memo: null }), { memo: null });
  assert.deepEqual(changes({}), {});
  for (const bad of [{ memmo: 'x' }, { name: null }, { memo: '' }, { memo: ' ' }, { phone: 10 }, JSON.parse('{"__proto__":"x"}'), { toString: 'x' }]) assert.throws(() => changes(bad), /모르는 칸|틀린 값/);
});

test('원고의 코드: 모르는 상태는 확인 중으로 보인다', async () => {
  const { label } = await book.evaluate('모르는 상태를 견디기', {}, ['label']);
  assert.deepEqual(['paid', 'held', undefined, 'toString'].map(label), ['결제됨', '확인 중', '확인 중', '확인 중']);
});
