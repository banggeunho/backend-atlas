// 서명은 실제 HMAC으로, SQL은 PostgreSQL에서 확인한다.
import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { KEY, NOW, T1, T2 } from './model.mjs';

const book = openChapter('security/14-webhook');
const tools = await book.evaluate('서명과 때를 본 다음에 읽기', { createHmac, timingSafeEqual }, ['sign', 'check']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-sec-webhook' }); });
after(() => lab?.stop());

test('표: 여섯 알림과 네 가지 확인', () => assert.deepEqual(book.experimentRows(0), T1(tools)));
test('표: 풀었다가 다시 만든 JSON', () => assert.deepEqual(book.experimentRows(1), T2(tools)));

test('원고의 코드: 옛 비밀도 받고, 때가 숫자가 아니면 거절한다', () => {
  const raw = Buffer.from('{"amount":1}');
  const note = (at) => ({ id: 'n', at, raw, signature: tools.sign(KEY, 'n', at, raw).toString('base64') });
  assert.deepEqual(tools.check(note(String(NOW - 300)), [Buffer.from('새 비밀'), KEY], NOW), { amount: 1 });
  assert.throws(() => tools.check(note('어제'), [KEY], NOW), /때가 맞지 않음/);
  assert.throws(() => tools.check(note(String(NOW)), [], NOW), /서명이 다름/);
  assert.throws(() => tools.check({ ...note(String(NOW)), signature: '' }, [KEY], NOW), /서명이 다름/);
});

test('원고의 SQL: 번호는 한 번만 적히고, 맞는 주문만 바뀐다', async () => {
  assert.equal(await lab.run('sec-webhook/scenes.mjs', 'inbox'), 1);
  assert.deepEqual(await lab.run('sec-webhook/scenes.mjs', 'paid'), ['paid', 'refunded', 'waiting', 'waiting']);
});
