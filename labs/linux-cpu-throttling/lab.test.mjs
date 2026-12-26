import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { difference, toEvidence } from './evidence.mjs';
import { createPool } from './pool.mjs';
import { positiveInteger } from './settings.mjs';
import { runningCount } from './running.mjs';
import { average, percentile } from './stats.mjs';
import { calculate } from './work.mjs';

test('cpu.stat에서 쓴 시간, 주기, 막힌 주기를 읽는다', () => {
  assert.deepEqual(toEvidence('usage_usec 3000\nnr_periods 10\nnr_throttled 4\nthrottled_usec 9000\n'), { cpuMs: 3, periods: 10, throttled: 4 });
});

test('주기 항목이 없으면 0으로 바꾸지 않고 실패한다', () => {
  assert.throws(() => toEvidence('usage_usec 3000\n'), /항목이 없음/);
});

const runRatio = async (files) => {
  const cgroup = await mkdtemp(join(tmpdir(), 'ratio-'));
  try {
    for (const [name, text] of Object.entries(files)) await writeFile(join(cgroup, name), text);
    return spawnSync('sh', [new URL('./ratio.sh', import.meta.url).pathname], { env: { ...process.env, CGROUP: cgroup, SECONDS_TO_WATCH: '0' }, encoding: 'utf8' });
  } finally {
    await rm(cgroup, { recursive: true });
  }
};

test('ratio.sh는 한도와 막힌 주기를 함께 보여 준다', async () => {
  const { status, stdout } = await runRatio({ 'cpu.max': 'max 100000\n', 'cpu.stat': 'usage_usec 1\nnr_periods 0\nnr_throttled 0\nnr_bursts 0\n' });
  assert.equal(status, 0);
  assert.equal(stdout, 'cpu.max: max 100000\n막힌 주기 0 / 0\n');
});

test('ratio.sh는 파일이나 항목이 없으면 0 / 0 대신 실패한다', async () => {
  for (const files of [{}, { 'cpu.stat': 'nr_periods 3\nnr_throttled 1\n' }, { 'cpu.max': 'max 100000\n' }, { 'cpu.max': 'max 100000\n', 'cpu.stat': 'usage_usec 1\nnr_periods 3\n' }]) {
    const { status, stdout, stderr } = await runRatio(files);
    assert.equal(status, 1);
    assert.match(stderr, /측정 실패/);
    assert.doesNotMatch(stdout, /막힌 주기/);
  }
});

test('누적 값은 두 번 읽어 차이를 본다', () => {
  assert.deepEqual(difference({ cpuMs: 5 }, { cpuMs: 9 }), { cpuMs: 4 });
});

test('정한 CPU 시간을 쓰면 계산을 멈춘다', () => {
  let calls = 0;
  calculate(4, () => ({ user: 2_000 * calls++, system: 0 }));
  assert.equal(calls, 4 / 2 + 1);
});

const fakeWorker = (log) => {
  const worker = new EventEmitter();
  worker.postMessage = (job) => log.push({ job, finish: () => worker.emit('message') });
  return worker;
};

test('워커 수만큼만 동시에 맡기고, 끝나면 다음 일을 맡긴다', async () => {
  const log = [];
  const run = createPool(2, () => fakeWorker(log));
  const third = [run('a'), run('b'), run('c')][2];
  assert.deepEqual(log.map(({ job }) => job), ['a', 'b']);
  log[0].finish();
  assert.equal(log[2].job, 'c');
  log[2].finish();
  await third;
});

test('/proc/stat에서 실행 가능한 스레드 수를 읽는다', () => {
  assert.equal(runningCount('processes 10\nprocs_running 7\nprocs_blocked 0\n'), 7);
});

test('백분위와 평균을 계산한다', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 0.5), 3);
  assert.equal(percentile([5, 1, 3, 2, 4], 0.99), 5);
  assert.equal(average([1, 2, 3]), 2);
});

test('잘못된 설정은 거절한다', () => {
  for (const value of [undefined, '', '0', '-1', '1.5', 'abc']) assert.throws(() => positiveInteger('WORKERS', value));
});
