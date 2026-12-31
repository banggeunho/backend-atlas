import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { get } from 'node:http';
import { test as base } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

const test = (name, job) => base(name, { timeout: 10_000 }, job);
const ask = async (port, path) => {
  const [response] = await once(get({ port, path, agent: false }), 'response');
  await once(response.resume(), 'end');
  return response.statusCode;
};
// 서버를 띄우고 요청을 보낸 뒤, 일이 진행 중일 때 SIGTERM을 두 번 보낸다
const run = async (CASE, during = async () => {}) => {
  const child = fork(new URL('./combined.mjs', import.meta.url), { env: { ...process.env, CASE }, silent: true });
  const said = [];
  let errors = '';
  child.stderr.on('data', (data) => (errors += data));
  const closed = once(child, 'close');
  const ready = Promise.withResolvers();
  child.on('message', (m) => (typeof m === 'string' ? said.push(m) : ready.resolve(m.port)));
  const port = await ready.promise;
  const working = during(port);
  await sleep(250);
  child.kill('SIGTERM');
  child.kill('SIGTERM');
  const [code] = await closed;
  return { code, said, errors, answer: await working };
};
const count = (said, text) => said.filter((line) => line.startsWith(text)).length;

test('요청, 작업, 예약을 모두 마친 뒤 풀을 닫고, 돌려준 작업에는 확인을 보내지 않는다', async () => {
  const { code, said, answer } = await run('ok', (port) => ask(port, '/order'));
  assert.deepEqual([code, answer], [0, 200]);
  for (const name of ['작업1', '작업2', '주문', '취소']) assert.equal(count(said, `저장 ${name}:1`), count(said, `저장 ${name}:2`), name);
  assert.ok(count(said, '저장 취소:1') > 0);
  assert.deepEqual([count(said, '확인 1'), count(said, '확인 2'), count(said, '확인 3')], [1, 1, 0]);
  assert.match(said.find((line) => line.startsWith('돌려줌')), /돌려줌 3 다음 [1-7]/);
  assert.equal(said.at(-1), '풀 닫음');
});
test('손님이 먼저 연결을 끊어도 주문 처리를 마친 뒤 풀을 닫는다', async () => {
  const leave = async (port) => {
    const request = get({ port, path: '/order', agent: false }).on('error', () => {});
    await sleep(100);
    request.destroy();
  };
  const { code, said } = await run('ok', leave);
  assert.equal(code, 0);
  assert.ok(said.includes('저장 주문:2'));
  assert.equal(said.at(-1), '풀 닫음');
});
test('요청이 실패하면 500으로 답하고 서버는 계속한다', async () => {
  const { code, errors, answer } = await run('ok', (port) => ask(port, '/broken'));
  assert.deepEqual([code, answer], [0, 500]);
  assert.match(errors, /요청 실패/);
});
test('실패한 작업에는 확인을 보내지 않는다', async () => {
  const { code, said, errors } = await run('jobfail');
  assert.deepEqual([code, count(said, '확인 1'), count(said, '확인 2')], [0, 1, 0]);
  assert.match(errors, /작업 실패 Error: 재고 없음/);
});
test('제한 시간을 넘기면 남은 일의 이름을 적고 1로 끝낸다', async () => {
  const { code, said, errors } = await run('late');
  assert.equal(code, 1);
  assert.match(errors, /남은 일: \[ '작업 1', '작업 2' \]/);
  assert.equal(count(said, '풀 닫음'), 0);
});
test('새 요청을 막지 못하면 하던 일은 마치되 풀을 닫지 않고 1로 끝낸다', async () => {
  const { code, said, errors } = await run('stopfail');
  assert.deepEqual([code, count(said, '확인 1'), count(said, '풀 닫음')], [1, 1, 0]);
  assert.match(errors, /닫지 못함/);
});
for (const [CASE, origin] of [['throw', 'uncaughtException'], ['reject', 'unhandledRejection']]) {
  test(`${CASE}: 남은 일과 함께 기록하고 바로 1로 끝난다`, async () => {
    const { code, said, errors } = await run(CASE);
    assert.equal(code, 1);
    const line = JSON.parse(errors.split('\n').find((l) => l.startsWith('{"origin"')));
    assert.equal(line.origin, origin);
    assert.ok(line.left.includes('작업 1'));
    assert.equal(count(said, '풀 닫음'), 0);
  });
}
