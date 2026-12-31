// 모형을 다시 돌리고, 원고의 통과 대체 경로를 정해진 시각과 실패로 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { RATE, ROOM, T1 } from './scenes.mjs';

const book = openChapter('llm/08-gateway');

test('표: 한도를 나눠 쓰는 방법', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(T1(), T1());
});

test('원고의 코드: 한도만큼만 내주고, 어림과 진짜의 차이를 돌려놓는다', async () => {
  const { bucket } = await book.evaluate('남은 토큰을 세는 통', {}, ['bucket']);
  const one = bucket({ rate: RATE, room: ROOM });
  assert.equal(one.take(ROOM, 0), true);
  assert.equal(one.take(1, 0), false);
  assert.equal(one.take(RATE, 1), true);
  one.settle(RATE, 1000);
  assert.equal(one.take(RATE - 1000, 1), true);
  assert.equal(one.take(1, 1), false);
  assert.equal(one.take(ROOM + 1, 1000), false);
  let sent = 0;
  const two = bucket({ rate: RATE, room: ROOM });
  for (let now = 0; now < 600; now += 0.1) if (two.take(2000, now)) sent += 2000;
  assert.ok(sent <= ROOM + RATE * 600 && sent > RATE * 590);
});

const way = (name, call, more = {}) => { const log = []; return { name, least: 0, most: 500, open: () => true, failed: () => log.push('실패'), call: async (...all) => { log.push('부름'); return call(...all); }, log, ...more }; };
const broken = async () => { throw new Error('500'); };

test('원고의 코드: 멈춘 길을 건너뛰고, 모두 안 되면 정해 둔 답을 준다', async () => {
  const { reply } = await book.evaluate('차례로 물어보기', { AbortSignal, Date, Math }, ['reply']);
  const soon = () => Date.now() + 1000;
  const bad = way('처음', broken);
  const good = way('다음', async () => '답');
  assert.deepEqual(await reply('질문', [bad, good], soon()), { by: '다음', text: '답' });
  assert.deepEqual(bad.log, ['부름', '실패']);
  const shut = way('닫힘', broken, { open: () => false });
  assert.deepEqual(await reply('질문', [shut, good], soon()), { by: '다음', text: '답' });
  assert.deepEqual(shut.log, []);
  assert.deepEqual(await reply('질문', [bad], soon()), { by: '정해 둔 답', text: null });
  const slow = way('느림', async () => '답', { least: 5000 });
  assert.equal((await reply('질문', [slow], soon())).by, '정해 둔 답');
  assert.equal((await reply('질문', [slow, good], soon())).by, '다음');
  await assert.rejects(reply('질문', [way('틀림', async () => { throw Object.assign(new Error('400'), { ours: true }); }), good], soon()), /400/);
  const stuck = way('안 끝남', (ask, signal) => new Promise((_, fail) => { signal.addEventListener('abort', () => fail(signal.reason)); }), { most: 30 });
  assert.equal((await reply('질문', [stuck, good], soon())).by, '다음');
});
