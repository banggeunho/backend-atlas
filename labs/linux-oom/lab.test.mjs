import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CASES, check, lastAlive, watch } from './cases.mjs';
import { prepare } from './datafile.mjs';
import { MIB, difference, exitCode, parseFlat, parseReadBytes } from './evidence.mjs';
import { createServer } from './images.mjs';
import { expected, parseArgs } from './slow.mjs';

const folder = (root = tmpdir()) => mkdtempSync(join(root, 'oom-'));

test('이름과 값을 읽는다', () => assert.deepEqual(parseFlat('oom 1\noom_kill 2\n'), { oom: 1, oom_kill: 2 }));

test('모든 디스크의 읽기를 더한다', () =>
  assert.equal(parseReadBytes('254:16 rbytes=10 wbytes=9 rios=1\n254:0 rbytes=5 wbytes=0\n7:0\n'), 15));

test('누적 값의 차이를 낸다', () => assert.deepEqual(difference({ oom: 3 }, { oom: 5 }), { oom: 2 }));

test('시그널로 끝나면 128을 더한다', () => {
  assert.equal(exitCode(null, 'SIGKILL'), 137);
  assert.equal(exitCode(null, 'SIGABRT'), 134);
  assert.equal(exitCode(0, null), 0);
});

test('실습 파일을 한 번만 만들고, 덜 만든 파일은 다시 만든다', () => {
  const path = join(folder('/data'), 'small.bin');
  prepare(path, 1);
  const madeAt = statSync(path).mtimeMs;
  assert.equal(statSync(prepare(path, 1)).mtimeMs, madeAt);
  writeFileSync(path, '끊김');
  assert.equal(statSync(prepare(path, 1)).size, MIB);
});

test('상한이 없으면 주소마다 남기고, 같은 주소는 다시 쓴다', () => {
  const { handle, size } = createServer(Infinity, () => Buffer.alloc(10));
  assert.equal(handle('a'), handle('a'));
  handle('b');
  assert.equal(size(), 20);
});

test('상한을 넘기 전에 가장 오래된 것부터 놓는다', () => {
  let made = 0;
  const { handle, size } = createServer(20, () => { made += 1; return Buffer.alloc(10); });
  ['a', 'b', 'c', 'b'].forEach(handle);
  assert.deepEqual([size(), made], [20, 3]);
  handle('a');
  assert.equal(made, 4);
});

test('상한보다 큰 것은 남기지 않고, 있던 것도 지우지 않는다', () => {
  let length = 5;
  const { handle, size } = createServer(8, () => Buffer.alloc(length));
  handle('작음');
  length = 10;
  assert.equal(handle('큼').length, 10);
  assert.equal(size(), 5);
});

test('예상과 다르게 끝난 실험은 실패로 본다', () => {
  const [item] = CASES;
  check(item, { grown: 8, code: 134, oom_kill: 0 });
  assert.throws(() => check(item, { grown: 8, code: 1, oom_kill: 0, log: '원인' }), /원인/);
  assert.throws(() => check(item, { grown: 0, code: 134, oom_kill: 0 }));
});

test('소식이 끊긴 자식은 끝내고 실패로 알린다', async () => {
  const script = join(folder(), 'hang.mjs');
  writeFileSync(script, 'setInterval(() => {}, 1000);');
  await assert.rejects(watch({ kind: 'x', size: 8 }, script, 300), /소식이 끊겨/);
});

test('느려지는 실험은 한도에 걸렸거나 직접 끝낸 것만 받아들인다', () => {
  assert.ok(expected({ code: 137, oomKill: 1, stopped: false }));
  assert.ok(expected({ code: 143, oomKill: 0, stopped: true }));
  assert.ok(!expected({ code: 1, oomKill: 0, stopped: false }));
  assert.ok(!expected({ code: 137, oomKill: 0, stopped: false }));
});

test('느려지는 실험은 잘못된 입력을 받지 않는다', () => {
  assert.deepEqual(parseArgs([]), [4, 16, 40]);
  [['abc'], ['4', '-1'], ['4', '16', 'NaN'], ['4', '16', '0']].forEach((args) => assert.throws(() => parseArgs(args)));
});

test('자식이 끝난 뒤에 읽은 값은 버린다', () => {
  assert.equal(lastAlive('앞의 값', '빈 값', true), '앞의 값');
  assert.equal(lastAlive('앞의 값', '새 값', false), '새 값');
});

test('자식만 한도에 걸려 죽고, 지켜보는 쪽은 남는다', async () => {
  const result = await watch({ kind: 'buffers', size: 512 });
  assert.equal(result.code, 137);
  assert.equal(result.oom_kill, 1);
  assert.ok(result.anon > result.external, '살아 있을 때의 anon에는 버퍼가 들어 있다');
});

test('밖에서 보낸 SIGKILL도 137이지만 oom_kill은 그대로다', async () => {
  const result = await watch({ kind: 'buffers', size: 64, killAt: 16 });
  assert.deepEqual([result.code, result.oom_kill], [137, 0]);
});

test('모르는 종류나 맞지 않는 크기는 실패로 끝난다', () =>
  [['nothing', '64'], ['buffers', 'Infinity'], ['buffers', '9']].forEach((args) =>
    assert.equal(spawnSync(process.execPath, ['grow.mjs', ...args]).status, 1)));

const shell = (docker, script, env = {}) => {
  const bin = folder();
  const log = join(bin, 'log');
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho "$@" >>${log}\n${docker}\n`);
  chmodSync(join(bin, 'docker'), 0o755);
  writeFileSync(log, '');
  const done = spawnSync('sh', script, { env: { PATH: `${bin}:${process.env.PATH}`, ...env }, encoding: 'utf8', timeout: 20_000 });
  return { ...done, calls: readFileSync(log, 'utf8') };
};

// 컨테이너마다 ID는 이름 앞에 id-를 붙인 것으로 답한다.
const fakeDocker = ({ log = '10\\t5\\t20\\t30', state = '137\\ttrue', running = 'false' }) => `case "$*" in
*State.Running*) echo ${running};;
*State.ExitCode*) printf '${state}\\n';;
inspect*) for last; do :; done; echo "id-$last";;
logs*) printf '${log}\\n';;
esac`;

test('choose.sh는 그동안의 최댓값을 낸다', () => {
  const done = shell(fakeDocker({ log: '1\\t5\\t90\\t99\\n2\\t4\\t20\\t30' }), ['choose.sh']);
  assert.equal(done.stdout.split('\n')[1], '그대로\t2\t5\t90\t99\t137\ttrue');
});

for (const script of ['choose.sh', 'codes.sh']) {
  test(`${script}는 컨테이너를 띄우지 못하면 실패로 끝난다`, () =>
    assert.notEqual(shell('case $1 in compose) exit 3;; esac', [script]).status, 0));
  test(`${script}는 예상과 다르게 끝나면 실패로 끝난다`, () => {
    const done = shell(fakeDocker({ state: '1\\tfalse' }), [script]);
    assert.equal(done.status, 1);
    assert.match(done.stderr, /예상과 다르게 끝남/);
  });
  test(`${script}는 끝나지 않는 컨테이너를 제한 시간까지만 기다린다`, () => {
    const done = shell(fakeDocker({ running: 'true' }), [script], { WAIT_SECONDS: '1' });
    assert.equal(done.status, 1);
    assert.match(done.stderr, /제한 시간/);
  });
  test(`${script}는 자기가 만든 컨테이너의 ID만 지운다`, () => {
    const { calls } = shell(fakeDocker({}), [script]);
    const made = [...calls.matchAll(/--name (\S+)/g)].map(([, name]) => `id-${name}`);
    const removed = [...calls.matchAll(/^rm -f (\S+)/gm)].map(([, id]) => id);
    assert.ok(made.length > 0);
    assert.deepEqual(removed, made);
  });
}

test('실행마다 컨테이너 이름이 다르다', () => {
  const name = () => shell(fakeDocker({}), ['choose.sh']).calls.match(/--name (\S+)/)[1];
  assert.notEqual(name(), name());
});

test('셸 스크립트의 문법이 맞다', () =>
  ['choose.sh', 'codes.sh', 'lib.sh'].forEach((file) => execFileSync('sh', ['-n', file])));
