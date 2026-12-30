// 두 표를 다시 얻고, 모르는 오류의 속이 손님에게 나가지 않는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { answer, Known, pay, payer, T1, T2 } from './scenes.mjs';

const book = openChapter('code-structure/07-errors');
test('표: 다룬 방법과 답', async () => assert.deepEqual(book.experimentRows(0), await T1()));
test('표: 함께 보낸 세 가지 일', () => assert.deepEqual(book.experimentRows(1), T2()));

test('원고의 코드: 아는 실패는 이름으로, 모르는 것은 감춰서 답하고 까닭은 모두 적는다', async () => {
  assert.deepEqual(await pay({ id: 'o1' }, payer()), { id: 'p1' });
  const caught = async (code) => pay({ id: 'o1' }, payer(code)).catch((error) => error);
  const lines = [];
  const log = (line) => lines.push(line);
  assert.deepEqual(answer(await caught('LIMIT'), log), { status: 409, code: 'CARD_LIMIT' });
  assert.equal(lines.length, 0);
  assert.deepEqual(answer(await caught('ETIMEDOUT'), log), { status: 202, code: 'CHECKING' });
  assert.deepEqual(lines[0].causes, ['주문 o1의 결제를 모름', 'ETIMEDOUT']);
  assert.deepEqual(answer('글자를 던짐', log), { status: 500, code: 'UNKNOWN' });
  assert.ok(new Known('A') instanceof Error);
});
