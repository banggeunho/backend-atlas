import test from 'node:test';
import assert from 'node:assert/strict';
import { createReplies } from './pg.mjs';

const finished = (code = '00000', message = '') => `\u0001${code}\u0001${message}\n`;
const FINISHED_ERR = '\u0001\n';

test('두 문장의 표시가 한 덩어리로 와도 결과를 모두 돌려준다', async () => {
  const replies = createReplies();
  const both = Promise.all([replies.next(), replies.next()]);
  replies.onErr(FINISHED_ERR + FINISHED_ERR);
  replies.onOut(`1\n${finished()}2|3\n${finished()}`);
  assert.deepEqual((await both).map(({ rows }) => rows), [[['1']], [['2', '3']]]);
});

test('표준 오류가 늦게 와도 문장과 결과의 짝이 맞는다', async () => {
  const replies = createReplies();
  const both = Promise.all([replies.next(), replies.next()]);
  replies.onOut(`1\n${finished()}${finished('55P03', 'lock timeout')}`);
  replies.onErr(FINISHED_ERR);
  replies.onErr(`ERROR: lock timeout\n${FINISHED_ERR}`);
  const [first, second] = await both;
  assert.deepEqual([first.code, first.notices], ['00000', '']);
  assert.deepEqual([second.code, second.message, second.notices], ['55P03', 'lock timeout', 'ERROR: lock timeout']);
});

test('psql이 끝나면 기다리던 문장과 그 뒤의 문장을 모두 거절한다', async () => {
  const replies = createReplies();
  const waiting = assert.rejects(replies.next(), /psql이 끝남: 연결 끊김/);
  replies.onErr('연결 끊김\n');
  replies.end();
  await waiting;
  await assert.rejects(replies.next(), /psql이 끝남/);
});

test('psql이 끝난 뒤 늦게 온 출력은 오류를 내지 않는다', async () => {
  const replies = createReplies();
  const waiting = assert.rejects(replies.next(), /psql이 끝남/);
  replies.end();
  await waiting;
  replies.onErr(FINISHED_ERR);
  assert.doesNotThrow(() => replies.onOut(finished()));
});
