import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { observe, parseCalls, PROGRAMS } from './ring.mjs';
import { checkHidden, javaHeap, nodeView, parseMaxHeap } from './runtimes.mjs';

test('JVM의 플래그에서 힙 한도를 MiB로 읽는다', () => {
  assert.equal(parseMaxHeap('   size_t MaxHeapSize      = 268435456   {product} {ergonomic}'), 256);
  assert.throws(() => parseMaxHeap('SoftMaxHeapSize = 1'), /찾지 못함/);
});

test('한도 1GiB가 보이면 두 런타임의 기본 힙은 한도보다 작다', () => {
  assert.ok(javaHeap() < 1024);
  assert.ok(nodeView().heap < 1024 ** 3);
  assert.equal(nodeView().constrained, 1024 ** 3);
});

test('힙 한도를 숫자로 정하면 그 값을 쓴다', () => assert.equal(javaHeap('-Xmx512m'), 512));

test('strace의 결과에서 오류 번호나 디스크립터를 읽는다', () => {
  assert.deepEqual(parseCalls('io_uring_setup(256, {flags=0}) = -1 EPERM (Operation not permitted)'), ['EPERM']);
  assert.deepEqual(parseCalls('[pid 9] io_uring_setup(256, {flags=0}) = 11'), ['11']);
  assert.deepEqual(parseCalls('+++ exited with 0 +++'), []);
});

test('Node.js는 이벤트 루프를 만들 때 io_uring이 막혀도 정상으로 끝난다', () => {
  const { calls } = observe(PROGRAMS['빈 프로그램']);
  assert.ok(calls.length > 0 && calls.every((code) => code === 'EPERM'), calls.join());
});

test('파일을 읽어도 io_uring_setup의 횟수는 빈 프로그램과 같다', () => {
  const reading = observe(PROGRAMS['파일 읽기']);
  assert.equal(reading.output, '읽음 true');
  assert.deepEqual(reading.calls, observe(PROGRAMS['빈 프로그램']).calls);
});

const fakeCommand = (name, script) => {
  const bin = mkdtempSync(join(tmpdir(), 'trends-'));
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, name), 0o755);
  return { bin, env: { PATH: `${bin}:${process.env.PATH}` } };
};

test('ring.mjs는 자식 프로세스가 실패하거나 신호로 끝나면 실패로 끝난다', () => {
  for (const script of ['exit 3', 'kill -9 $$']) {
    assert.notEqual(spawnSync(process.execPath, ['ring.mjs'], { env: fakeCommand('strace', script).env }).status, 0, script);
  }
});

test('한도가 보이거나 힙이 한도보다 작으면 hidden 단계는 실패로 끝난다', () => {
  assert.doesNotThrow(() => checkHidden('max', 3004));
  assert.throws(() => checkHidden('1073741824', 3004), /가려지지 않음/);
  assert.throws(() => checkHidden('max', 256), /크지 않음/);
  assert.notEqual(spawnSync(process.execPath, ['see.mjs', 'hidden']).status, 0);
  assert.equal(spawnSync(process.execPath, ['see.mjs', 'visible']).status, 0);
});

test('io_uring_setup과 bpf는 EPERM, 허용된 epoll_create1은 EINVAL로 거절된다', () => {
  const lines = execFileSync('python3', ['-B', 'blocked.py'], { encoding: 'utf8' }).trim().split('\n');
  const seen = Object.fromEntries(lines.map((line) => line.split('\t')));
  assert.equal(seen.epoll_create1, 'EINVAL');
  assert.equal(seen.io_uring_setup, 'EPERM');
  assert.equal(seen.bpf, 'EPERM');
});

test('run.sh는 컨테이너가 실패하면 실패로 끝난다', () => {
  assert.equal(spawnSync('sh', ['run.sh'], { env: fakeCommand('docker', 'exit 3').env }).status, 3);
});

test('run.sh는 hidden 단계에 한도가 가려졌는지 확인하게 한다', () => {
  const { bin, env } = fakeCommand('docker', 'echo "$@" >> "$(dirname "$0")/calls"');
  assert.equal(spawnSync('sh', ['run.sh'], { env }).status, 0);
  assert.match(readFileSync(join(bin, 'calls'), 'utf8'), /see\.mjs hidden$/m);
});
