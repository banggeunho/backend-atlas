import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startLab } from './lab.mjs';

const NAME = 'node-pg-tx-common';
const running = () => execFileSync('docker', ['ps', '-a', '--format', '{{.Names}} {{.Size}}'], { encoding: 'utf8' }).split('\n').filter((l) => l.startsWith(NAME));
let lab;
before(async () => { lab = await startLab({ name: NAME, settings: { max_connections: 30 } }); });
after(() => { lab?.stop(); assert.deepEqual(running(), []); });

test('이름과 메모리의 규칙을 어기면 띄우지 않는다', async () => {
  await assert.rejects(startLab({ name: 'tx-foo' }), /node-pg-tx-/);
  await assert.rejects(startLab({ name: 'node-pg-tx-foo', dbMemory: 400 }), /512MiB/);
});

test('두 컨테이너의 메모리는 합쳐 512MiB이고 스왑이 없다', () => {
  const limits = execFileSync('docker', ['inspect', '-f', '{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}}', lab.db, lab.app], { encoding: 'utf8' }).trim().split('\n').map((l) => l.split(' ').map(Number));
  assert.equal(limits.reduce((sum, [memory]) => sum + memory, 0), 512 * 1024 ** 2);
  assert.ok(limits.every(([memory, swap]) => memory === swap));
});

test('상대가 락을 기다리는 것을 확인하고, 오류 코드를 값으로 받는다', async () => {
  assert.deepEqual(await lab.run('tx-common/fixture.mjs', 'blocked'), { waited: true, failed: '22012', limit: '30' });
});

test('TypeORM이 보낸 SQL을 연결 번호와 함께 적는다', async () => {
  assert.deepEqual(await lab.run('tx-common/fixture.mjs', 'recorded'), { failed: '22012', hasPid: true, max: 2 });
});

test('실패한 프로그램은 원인을, 시간 제한은 따로 알린다', async () => {
  await assert.rejects(lab.run('tx-common/fixture.mjs', 'broken'), /일부러 낸 오류/);
  const { timedOut } = await lab.start('tx-common/fixture.mjs', ['slow'], 1);
  assert.equal(timedOut, true);
  const ended = await lab.start('tx-common/fixture.mjs', ['terminated']);
  assert.deepEqual([ended.code, ended.timedOut], [143, false]);
});

test('이름이 겹치면 거절하고, 먼저 있던 컨테이너는 지우지 않는다', async () => {
  lab.stop();
  for (const taken of [`${NAME}-taken-db`, `${NAME}-taken-app`]) {
    const other = execFileSync('docker', ['create', '--name', taken, 'node:24.22.2-alpine', 'true'], { encoding: 'utf8' }).trim();
    try {
      await assert.rejects(startLab({ name: `${NAME}-taken` }), /already in use/);
      assert.deepEqual(running().map((line) => line.split(' ')[0]), [taken]);
    } finally {
      execFileSync('docker', ['rm', other]);
    }
  }
});

test('SIGHUP으로 끊겨도 함께 띄운 실습을 모두 치운다', async () => {
  lab.stop();
  const program = `import { startLab } from ${JSON.stringify(new URL('./lab.mjs', import.meta.url).href)};
    for (const n of ['one', 'two']) await startLab({ name: '${NAME}-' + n, dbMemory: 160, appMemory: 64 });
    console.log('ready'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', program], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error('띄우지 못함'))); });
  assert.equal(running().length, 4);
  child.kill('SIGHUP');
  await new Promise((resolve) => { child.once('exit', resolve); });
  assert.deepEqual(running(), []);
});
