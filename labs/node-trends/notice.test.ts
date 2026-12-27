import assert from 'node:assert/strict';
import test from 'node:test';
import { remind } from './remind.ts';

test('1분 뒤에 보낸다', (t) => {
  t.mock.timers.enable({
    apis: ['setTimeout'] });
  const send = t.mock.fn();
  remind(7, send);
  t.mock.timers.tick(59_999);
  assert.equal(send.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(send.mock.callCount(), 1);
});
