import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startLab } from './lab.mjs';

const NAME = 'node-redis-common';
const FIXTURE = 'redis-common/fixture.mjs';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const names = (...args) => docker(...args).split('\n').filter((line) => line.startsWith(NAME));
const containers = () => names('ps', '-a', '--format', '{{.Names}}');
const networks = () => names('network', 'ls', '--format', '{{.Name}}');
let lab;

before(async () => { lab = await startLab({ name: NAME, servers: [{}, { product: 'redis' }], memory: 128 }); });
after(() => { lab?.stop(); assert.deepEqual([containers(), networks()], [[], []]); });

test('규칙을 어기면 띄우지 않는다', async () => {
  await assert.rejects(startLab({ name: 'redis-foo' }), /node-redis-/);
  await assert.rejects(startLab({ name: `${NAME}-big`, memory: 400 }), /512MiB/);
  await assert.rejects(startLab({ name: `${NAME}-many`, servers: 7, memory: 32 }), /1~6대/);
  await assert.rejects(startLab({ name: `${NAME}-unknown`, product: 'memcached' }), /모르는 제품/);
});

test('스왑, 바깥으로 나가는 길, 호스트 포트가 없다', () => {
  const ids = [...lab.servers, lab.app];
  const limits = docker('inspect', '-f', '{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{len .HostConfig.PortBindings}}', ...ids).split('\n').map((line) => line.split(' ').map(Number));
  assert.ok(limits.every(([memory, swap, ports]) => memory === swap && ports === 0));
  assert.ok(limits.reduce((sum, [memory]) => sum + memory, 0) <= 512 * 1024 ** 2);
  assert.equal(docker('network', 'inspect', '-f', '{{.Internal}}', lab.network), 'true');
});

test('서버마다 제품을 다르게 띄우고, 실패를 값으로 받는다', async () => {
  const result = await lab.run(FIXTURE, 'basic');
  assert.deepEqual([result.product, result.value, result.other, result.limit], ['valkey', '10000', null, '64.00M']);
  assert.match(result.failed.message, /^WRONGTYPE/);
  assert.match(lab.cli(['INFO', 'server']), /valkey_version:9\.2\.2/);
  assert.match(lab.cli(['INFO', 'server'], 2), /redis_version:8\.12\.2/);
});

test('중간 다리: 응답만 버리면 실행돼 있고, 명령을 버리면 실행되지 않는다', async () => {
  const { reply, request, again } = await lab.run(FIXTURE, 'bridge');
  assert.deepEqual([reply.ok, reply.left, request.ok, request.left, again], [false, '1', false, null, 'PONG']);
});

test('프로그램이 부탁하면 멈추고, 재개하고, 죽이고, 다시 켠다', async () => {
  const result = await lab.run(FIXTURE, 'host');
  assert.deepEqual([result.paused, result.resumed, result.afterKill], ['답 없음', '1', null]);
  assert.match(result.unknown, /할 수 없는 동작/);
});

test('정상 종료하면 서버가 스스로 끝난다', () => {
  lab.act('shutdown', 2);
  assert.match(lab.logs(2), /ready to exit/);
  assert.equal(docker('inspect', '-f', '{{.State.ExitCode}}', lab.servers[1]), '0');
  lab.act('start', 2);
});

test('DB 대역은 정한 곳에서 멈추고 조회 수를 센다', async () => {
  assert.deepEqual(await lab.run(FIXTURE, 'db'), { old: { price: 10000 }, now: { price: 12000 }, none: null, reads: 3, writes: 1 });
});

test('원고의 조각을 실행해 만든 이름을 돌려준다', async () => {
  assert.deepEqual(await lab.run(FIXTURE, 'snippet'), { four: 4 });
});

test('실패한 프로그램은 원인을, 시간 제한은 따로 알린다', async () => {
  await assert.rejects(lab.run(FIXTURE, 'broken'), /일부러 낸 오류/);
  assert.equal((await lab.start(FIXTURE, ['slow'], 1)).timedOut, true);
  assert.deepEqual(lab.oomKilled(), []);
});

test('이름이 겹치면 거절하고, 먼저 있던 것은 지우지 않는다', async () => {
  lab.stop();
  const taken = `${NAME}-taken`;
  const container = docker('create', '--name', `${taken}-s1`, 'node:26.15.1-slim', 'true');
  try {
    await assert.rejects(startLab({ name: taken }), /already in use/);
    assert.deepEqual([containers(), networks()], [[`${taken}-s1`], []]);
  } finally {
    docker('rm', container);
  }
  const network = docker('network', 'create', '--internal', `${taken}-net`);
  try {
    await assert.rejects(startLab({ name: taken }), /already exists/);
    assert.deepEqual([containers(), networks()], [[], [`${taken}-net`]]);
  } finally {
    docker('network', 'rm', network);
  }
});

test('SIGHUP으로 끊겨도 함께 띄운 실습을 모두 치운다', async () => {
  const program = `import { startLab } from ${JSON.stringify(new URL('./lab.mjs', import.meta.url).href)};
    for (const n of ['one', 'two']) await startLab({ name: '${NAME}-' + n, memory: 128, appMemory: 64 });
    console.log('ready'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', program], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error('띄우지 못함'))); });
  assert.equal(containers().length, 4);
  child.kill('SIGHUP');
  await new Promise((resolve) => { child.once('exit', resolve); });
  assert.deepEqual([containers(), networks()], [[], []]);
});
