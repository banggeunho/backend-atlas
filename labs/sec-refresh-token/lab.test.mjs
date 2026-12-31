// 표는 가상 시계로, SQL은 PostgreSQL에서 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { T1, T2 } from './model.mjs';

const book = openChapter('security/07-refresh-token');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-sec-refresh' }); });
after(() => lab?.stop());
const scene = (name) => lab.run('sec-refresh-token/scenes.mjs', name);

test('표: 훔친 사람이 들어온 시간과 봐주는 시간', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});

test('SQL: 닫는 중에 온 갱신은 기다렸다가 거절된다', async () => {
  assert.deepEqual(await scene('race'), { closing: '닫음', waiting: '거절' });
});

test('SQL: 쓴 것이 다시 오면 새것까지 끊기고, 끝 기한이 지난 로그인은 이어지지 않는다', async () => {
  assert.deepEqual(await scene('reuse'), { first: '새것을 줌', soon: '새것을 줌', late: '닫음', next: '거절', ended: '거절' });
});

test('원고의 코드: 갱신은 하나로 모으고, 원래 요청은 한 번만 다시 보낸다', async () => {
  const { call } = await book.evaluate('갱신은 한 번만 묻고 함께 기다리기', {}, ['call']);
  let [asked, sent, now] = [0, 0, '옛'];
  const token = () => now;
  const ask = async () => { asked += 1; await new Promise((ok) => setTimeout(ok, 10)); now = '새'; };
  const send = async (used) => { sent += 1; return { status: used === '새' ? 200 : 401 }; };
  const all = await Promise.all([1, 2, 3].map(() => call(send, ask, token)));
  assert.deepEqual([all.map((one) => one.status), asked, sent], [[200, 200, 200], 1, 6]);
  // 답을 기다리는 사이 다른 요청이 이미 바꿨으면 다시 갱신하지 않는다
  now = '옛';
  const late = async (used) => { now = '새'; return send(used); };
  assert.equal((await call(late, ask, token)).status, 200);
  assert.equal(asked, 1);
  now = '옛';
  await assert.rejects(call(send, async () => { throw new Error('갱신 실패'); }, token), /갱신 실패/);
});
