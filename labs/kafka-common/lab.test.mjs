// 브로커를 띄우는 시험. measure-turn.sh로 차례를 받아 실행한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { runDocker as docker, startLab } from './lab.mjs';
import { MEMORY_LIMIT } from './settings.mjs';

const NAME = 'node-kafka-common';
const FIXTURE = 'kafka-common/fixture.mjs';
const names = (...args) => docker(...args).split('\n').filter((line) => line.startsWith(NAME));
const left = () => [names('ps', '-a', '--format', '{{.Names}}'), names('network', 'ls', '--format', '{{.Name}}')];
let lab;

before(async () => { lab = await startLab({ name: NAME, db: { memory: 80 } }); });
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual([left(), killed], [[[], []], []]);
});

test('스왑, 바깥으로 나가는 길, 호스트 포트가 없고 메모리의 합이 한도 안이다', () => {
  const ids = [...lab.brokers, lab.app, lab.db];
  const limits = docker('inspect', '-f', '{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{len .HostConfig.PortBindings}}', ...ids).split('\n').map((line) => line.split(' ').map(Number));
  assert.ok(limits.every(([memory, swap, ports]) => memory > 0 && memory === swap && ports === 0));
  assert.ok(limits.reduce((sum, [memory]) => sum + memory, 0) <= MEMORY_LIMIT * 1024 ** 2);
  assert.equal(docker('network', 'inspect', '-f', '{{.Internal}}', lab.network), 'true');
});

test('두 클라이언트가 같은 키를 같은 파티션에 넣는다', async () => {
  const { values, partitions, ends } = await lab.run(FIXTURE, 'clients');
  assert.deepEqual([values, partitions, ends], [['confluent', 'kafkajs'], 1, [0, 0, 2]]);
});

test('응답을 버린 발행은 남고, 요청을 버린 발행은 남지 않는다', async () => {
  assert.deepEqual(await lab.run(FIXTURE, 'bridge'), {
    dropResponse: { ok: true, hit: 1, values: ['paid', 'paid'] },
    dropRequest: { ok: true, hit: 1, values: ['paid'] },
  });
});

test('커밋 전에 끝낸 컨슈머는 커밋을 남기지 않는다', async () => {
  const { killed, got, committed } = await lab.run(FIXTURE, 'worker');
  assert.deepEqual([killed.signal, got, committed[0] ?? null], ['SIGKILL', ['0'], null]);
});

test('브로커를 껐다 켜도 메시지가 남고, 모르는 동작은 거절한다', async () => {
  const { values, unknown } = await lab.run(FIXTURE, 'host');
  assert.deepEqual(values, ['1']);
  assert.match(unknown, /할 수 없는 동작/);
});

test('PostgreSQL에 붙는다', async () => {
  assert.deepEqual(await lab.run(FIXTURE, 'db'), { n: 1 });
  assert.equal(lab.sql('SELECT 2'), '2');
});

test('안에서 난 오류를 숨기지 않는다', async () => {
  await assert.rejects(lab.run(FIXTURE, 'broken'), /일부러 낸 오류/);
});
