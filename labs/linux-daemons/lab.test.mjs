import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { closingRow, endingResult, relationRow, splitRuns } from './checks.mjs';
import { listen, notifyReady, readMs } from './db.mjs';
import { STARTED, summarize } from './report.mjs';
import { connectOnce, connectWithin } from './settle.mjs';
import { parseJournal, parseShow, unitText } from './systemd.mjs';

const refused = async () => { throw Object.assign(new Error('거절'), { code: 'ECONNREFUSED' }); };
const fakeClock = () => {
  let at = 0;
  return { now: () => at, wait: async (ms) => { at += ms; } };
};

test('시간 설정은 0 이상의 정수만 받는다', () => {
  assert.equal(readMs(undefined, 300), 300);
  assert.equal(readMs('0', 300), 0);
  assert.throws(() => readMs('빠르게', 300));
  assert.throws(() => readMs('-1', 300));
});

test('알림 소켓이 없으면 준비를 알리지 않는다', () => {
  const calls = [];
  const run = (...args) => calls.push(args[0]);
  assert.equal(notifyReady({}, run), false);
  assert.equal(notifyReady({ NOTIFY_SOCKET: '/run/x' }, run), true);
  assert.deepEqual(calls, ['systemd-notify']);
});

test('DB가 접속을 받으면 연결하고, 닫히면 ECONNREFUSED로 실패한다', async () => {
  const server = await new Promise((resolve) => { listen(0, resolve); });
  const { port } = server.address();
  const socket = await connectOnce(port);
  socket.destroy();
  server.close();
  await once(server, 'close');
  await assert.rejects(connectOnce(port), { code: 'ECONNREFUSED' });
});

test('재시도하지 않으면 한 번만 연결해 본다', async () => {
  let tries = 0;
  await assert.rejects(connectWithin(() => { tries += 1; return refused(); }, 0, fakeClock()));
  assert.equal(tries, 1);
});

test('제한 시간 안에 DB가 준비되면 연결하고, 넘기면 실패한다', async () => {
  let tries = 0;
  const readyAfter = (count) => () => { tries += 1; return tries > count ? '연결' : refused(); };
  assert.equal(await connectWithin(readyAfter(20), 60_000, fakeClock()), '연결');
  assert.equal(tries, 21);
  tries = 0;
  await assert.rejects(connectWithin(readyAfter(100), 60_000, fakeClock()), { code: 'ECONNREFUSED' });
  assert.equal(tries, 61);
});

test('시작한 횟수와 연결된 때를 DB를 띄운 때부터 센다', () => {
  const settle = [{ at: 10.1, id: STARTED }, { at: 15.5, id: STARTED }, { at: 16, text: 'DB에 연결됨' }];
  assert.deepEqual(summarize(settle, 10, 'active'), { starts: 2, last: 5.5, connected: 6, state: '실행 중' });
  assert.equal(summarize([], 10, 'failed').state, '꺼짐(failed)');
  assert.throws(() => summarize(settle, 0, 'active'));
});

test('systemctl과 journalctl의 출력을 읽는다', () => {
  assert.deepEqual(parseShow('Result=exit-code\nEnvironment=A=1\n'), { Result: 'exit-code', Environment: 'A=1' });
  assert.deepEqual(parseJournal('{"__MONOTONIC_TIMESTAMP":"1500000","MESSAGE":"가"}\n'), [{ at: 1.5, id: undefined, text: '가' }]);
  assert.equal(unitText({ Unit: ['After=a'], Service: ['Type=exec'] }), '[Unit]\nAfter=a\n\n[Service]\nType=exec\n');
});

test('켜자마자 한 실행과 정각의 실행을 나눈다', () =>
  assert.deepEqual(splitRuns([100.05, 131.4, 140.02], 102, 131), { before: 1, missed: 3, caughtUp: 1, scheduled: 1 }));

test('정산이 시작하지 못했으면 시작한 때를 내지 않고 실패한다', () => {
  const good = { pulled: true, active: true, waited: 2.04 };
  assert.deepEqual(relationRow(['Requires', 'After'], good, { active: false }), ['Requires + After', '예', '2.0초', '정산도 시작 안 함']);
  assert.throws(() => relationRow(['Wants'], { pulled: true, active: false, waited: -300 }, { active: true }));
  assert.throws(() => relationRow(['Wants'], { pulled: true, active: true, waited: -300 }, { active: true }));
});

test('끝나지 않은 프로그램을 꺼진 채로 세지 않는다', () => {
  assert.equal(endingResult({ NRestarts: '1', ActiveState: 'active' }), '다시 시작');
  assert.equal(endingResult({ NRestarts: '0', ActiveState: 'inactive' }), '꺼진 채');
  assert.equal(endingResult({ NRestarts: '0', ActiveState: 'failed' }), '꺼진 채');
  assert.throws(() => endingResult({ NRestarts: '0', ActiveState: 'active' }));
});

test('다시 시작한 기록이 모자라면 실패한다', () => {
  const read = (input) => spawnSync('awk', ['-v', 'want=2', '-f', 'restarts.awk'], { input, encoding: 'utf8' });
  const full = read('0 start\n1000000000 die\n1200000000 start\n2000000000 die\n2500000000 start\n');
  assert.equal(full.stdout, '다시 시작 1\t0.20초 뒤\n다시 시작 2\t0.50초 뒤\n');
  assert.equal(full.status, 0);
  assert.notEqual(read('').status, 0);
  assert.notEqual(read('1000000000 die\n1200000000 start\n').status, 0);
});

// docker 대신 부른 인자를 적는 함수를 둔다. ps는 이번 실행의 컨테이너 ID를 돌려준다.
const FAKE = `docker() {
  echo "$*" >&2
  case $1 in ps) echo id-mine ;; esac
}
. ./lib.sh
up a as-is`;

test('시작하기 전에 컨테이너를 지우지 않고, 끝나면 이번에 만든 ID만 지운다', () => {
  const shell = () => spawnSync('sh', ['-c', FAKE], { encoding: 'utf8' });
  const calls = shell().stderr.trim().split('\n');
  assert.match(calls[0], /^compose .*run -d /);
  assert.deepEqual(calls.filter((call) => call.startsWith('rm')), ['rm -f id-mine']);
  const nameOf = (text) => text.match(/--name (\S+)/)[1];
  assert.notEqual(nameOf(shell().stderr), nameOf(calls[0]));
});

test('마감이 끝난 뒤에만 실행한 횟수와 결과를 낸다', () => {
  assert.deepEqual(closingRow('가', { NRestarts: '0', Result: 'exit-code', ActiveState: 'failed' }), ['가', '1번', '실패(exit-code)']);
  assert.deepEqual(closingRow('나', { NRestarts: '3', Result: 'success', ActiveState: 'inactive' }), ['나', '4번', '성공']);
  assert.throws(() => closingRow('다', { NRestarts: '3', Result: 'success', ActiveState: 'activating' }));
});
