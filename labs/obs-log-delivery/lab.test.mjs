// 원고의 코드와 표를 그대로 실행해 견준다. 도커의 시간에 따라 조금씩 달라지는 수는 어림으로 본다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('observability/04-log-delivery');
const here = fileURLToPath(new URL('.', import.meta.url));
const IMAGE = 'node:24.22.2-alpine';
const near = (value, want) => assert.ok(Math.abs(value - want) <= want * 0.25, `${value}은 ${want}과 다름`);

test('표: 바로 끝내면 내보내지 못한 줄을 잃는다', () => {
  const rows = ['now', 'later'].map((way) => execFileSync('docker', ['run', '--rm', '--name', 'node-pg-obs-leave', '-v', `${here}:/w:ro`, IMAGE, 'sh', '-c', `node /w/leave.mjs ${way} | (sleep 1; wc -l)`], { encoding: 'utf8' }).trim());
  const [now, later] = book.experimentRows(0).map((row) => Number(row[2].replace(/\D/g, '')));
  near(Number(rows[0]), now);
  assert.equal(Number(rows[1]), later);
});

test('표: 기다리면 서버가 꺼지고, 버리면 서버는 살고 줄을 잃는다', () => {
  const [wait, drop] = ['blocking', 'non-blocking'].map((mode) => JSON.parse(execFileSync('bash', [`${here}stall.sh`, mode], { encoding: 'utf8' })));
  assert.deepEqual(wait.state, { status: 'exited', code: 137, oom: true });
  assert.deepEqual(drop.state, { status: 'running', code: 0, oom: false });
  near(wait.last.at, 22_000);
  near(wait.last.done, 22_000);
  assert.ok(wait.seen > 2500 && wait.seen < 4500, `닿은 줄 ${wait.seen}`);
  assert.equal(drop.last.done, 25_000);
  assert.equal(drop.last.waiting, 0);
  assert.ok(drop.seen > 4500 && drop.seen < 7500, `닿은 줄 ${drop.seen}`);
  assert.match(book.experimentRows(1).flat().join(' '), /22초.*약 2만 2천 줄 3~4천 줄.*2만 5천 줄 5~7천 줄/);
});

test('번호가 건너뛴 곳을 찾는다', async () => {
  const { numbered, gapsOf } = await book.evaluate('줄에 번호를 붙이고 빈 곳 찾기', { BOOT_ID: 'b1' }, ['numbered', 'gapsOf']);
  const rows = [1, 2, 3, 4, 5, 6].map((at) => numbered({ at })).filter(({ at }) => ![3, 4].includes(at));
  assert.deepEqual(gapsOf(rows), [{ after: 2, until: 5, lost: 2 }]);
  assert.deepEqual(gapsOf(rows.slice(0, 2)), []);
  assert.deepEqual(gapsOf(rows.slice(2)), [{ after: null, until: 5, lost: 4 }]);
});

test('원고의 끝내는 함수는 남은 일을 기다리고, 오래 걸리면 끊는다', async () => {
  const [exits, timers] = [[], []];
  const process = { exitCode: undefined, exit: (code) => exits.push(code) };
  let closed = 0;
  const setTimeout = (callback, ms) => { timers.push([callback, ms]); return { unref: () => {} }; };
  const { leave } = await book.evaluate('마지막 줄까지 내보내고 끝내기', { process, setTimeout, closeAll: () => { closed += 1; } }, ['leave']);
  leave(1);
  assert.deepEqual([process.exitCode, closed, exits.length, timers[0][1]], [1, 1, 0, 5000]);
  timers[0][0]();
  assert.deepEqual(exits, [1]);
});
