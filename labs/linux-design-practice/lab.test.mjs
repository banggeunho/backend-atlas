import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import net from 'node:net';
import { once } from 'node:events';
import { test } from 'node:test';
import { CASES, checkEstablished, runCase, startServer, stopServer } from './connect.mjs';
import { DEFAULTS, averageInFlight, cpuNeeded, filesFor, fixedMemory, memoryFor, simulate, simulateLimited, simulateSteady } from './design.mjs';
import { parseOverflows, parseQueue } from './kernel.mjs';
import { probe, readStatus } from './probe.mjs';
import { createQuotaLoop } from './quota.mjs';
import { readRounds } from './rounds.mjs';

const LOST = { ...DEFAULTS, servers: 2 };

test('LISTEN 줄의 받은 쪽 값을 쌓인 연결로 읽는다', () => {
  const table = 'sl local rem st tx:rx\n 0: 0100007F:0BB8 00000000:0000 0A 00000000:00000200 00:0\n';
  assert.equal(parseQueue(table, 3000), 512);
  assert.equal(parseQueue(table, 3001), null);
});

test('넘친 수를 이름으로 찾는다', () => {
  assert.equal(parseOverflows('TcpExt: A ListenOverflows B\nTcpExt: 1 7 3\n'), 7);
});

test('반복 횟수는 양의 정수만 받는다', () => {
  assert.equal(readRounds('5'), 5);
  assert.equal(readRounds(undefined), 1);
  for (const wrong of ['0', '-1', '1.5', 'abc', 'Infinity', '']) assert.throws(() => readRounds(wrong), /양의 정수/);
});

test('상태 줄이 다 와야 상태 코드를 읽는다', () => {
  assert.equal(readStatus('HTTP/1.1 503 Service Unavailable\r\n'), '503');
  assert.equal(readStatus('HTTP/1.1 503'), null);
  assert.equal(readStatus('hello\r\n'), null);
});

test('200이 아닌 답을 200으로 적지 않는다', async () => {
  const server = net.createServer((socket) => socket.on('error', () => {}).end('HTTP/1.1 500 Internal Server Error\r\n\r\n')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    assert.equal((await probe(server.address().port)).answer, '500');
  } finally {
    server.close();
  }
});

test('행사 주문에는 CPU 1.2개가 들고, 한 대에 평균 20건이 머문다', () => {
  assert.equal(cpuNeeded(DEFAULTS), 1.2);
  assert.equal(averageInFlight(DEFAULTS), 20);
});

test('상한 안에서는 모델에 넣은 메모리와 fd가 한도에 닿지 않는다', () => {
  assert.equal(memoryFor(DEFAULTS, 100), 380);
  assert.equal(filesFor(DEFAULTS, 100), 240);
});

test('상한이 없으면 메모리가 fd보다 먼저 모자란다', () => {
  const { over } = simulate(DEFAULTS);
  assert.ok(over.캐시 < over.메모리 && over.메모리 < over.fd);
  assert.ok(fixedMemory(DEFAULTS, 329) > DEFAULTS.memoryLimit);
});

test('상한이 있으면 그 수를 넘지 않고, 결제가 빨라진 뒤에는 거절이 멈춘다', () => {
  const run = simulate(DEFAULTS, { cap: 100 });
  assert.equal(run.peak, 100);
  assert.equal(run.rejected, run.slowArrived - run.slowAccepted + run.rejectedAfterSlow);
  assert.ok(run.rejectedAfterSlow > 0);
  assert.ok(run.lastRejected < 40 + DEFAULTS.slowMs / 1_000 + 1);
});

test('평균에 맞춘 상한은 평소에도 거절하고, 여유를 둔 상한은 거절하지 않는다', () => {
  const slower = { ...LOST, payMs: 1_200 };
  assert.ok(simulateSteady(slower, { cap: 195, seed: 1 }).rejected > 0);
  assert.equal(simulateSteady(slower, { cap: 270, seed: 1 }).rejected, 0);
  assert.equal(simulateSteady({ ...LOST, payMs: 2_000 }, { cap: 420, seed: 1 }).rejected, 0);
  assert.equal(simulateSteady(LOST, { cap: DEFAULTS.cap, seed: 1 }).rejected, 0);
});

const MEASURED = { ...LOST, cpuMs: 4.5, containerCpuMs: 5.5 };
const inMs = (seconds) => Math.round(seconds * 1_000);

test('주기의 몫을 다 쓰면 다음 주기까지 멈춘다', () => {
  // 60ms에 CPU 120ms를 쓰므로 50ms에 몫 100ms가 끝나고, 남은 10ms는 다음 주기에 한다.
  const loop = createQuotaLoop({ cpuMs: 60, containerCpuMs: 120, cpuLimit: 1 });
  assert.equal(inMs(loop.compute(0)), 110);
  assert.equal(loop.throttledPeriods(), 1);
});

test('쉬는 동안 지난 주기의 몫은 남지 않고, 새 주기에는 몫이 다시 찬다', () => {
  const loop = createQuotaLoop({ cpuMs: 40, containerCpuMs: 80, cpuLimit: 1 });
  assert.equal(inMs(loop.compute(0)), 40);
  assert.equal(inMs(loop.compute(0.25)), 290);
  assert.equal(loop.throttledPeriods(), 0);
});

test('주기에 걸친 계산은 두 주기의 몫을 나눠 쓴다', () => {
  const loop = createQuotaLoop({ cpuMs: 40, containerCpuMs: 80, cpuLimit: 1 });
  assert.equal(inMs(loop.compute(0.08)), 120);
  assert.equal(loop.throttledPeriods(), 0);
});

test('한도에 닿지 않으면 한도가 없는 이벤트 루프와 응답 시간이 같다', () => {
  const limited = simulateLimited({ ...MEASURED, cpuLimit: 2 }, { seed: 1 });
  assert.equal(limited.throttled, 0);
  assert.equal(inMs(limited.response99), inMs(simulateSteady(MEASURED, { cap: MEASURED.cap, seed: 1 }).response99));
});

test('한 대를 잃으면 주기의 일부가 막히지만 99%는 1초 안에 끝난다', () => {
  const run = simulateLimited(MEASURED, { seed: 1 });
  assert.ok(run.throttled > 0.2 && run.throttled < 0.3);
  assert.ok(run.response99 < 0.3);
  assert.equal(run.rejected, 0);
});

test('막힌 서버에서 맺어진 연결 수가 다르면 멈춘다', () => {
  checkEstablished(512, { block: true, held: 600 });
  checkEstablished(600, { block: true, held: 600, backlog: 1_024 });
  checkEstablished(552, { held: 600 });
  assert.throws(() => checkEstablished(511, { block: true, held: 600 }), /512개여야/);
});

test('신호로 이미 끝난 서버는 기다리지 않는다', async () => {
  const child = spawn('sleep', ['30']);
  child.kill('SIGKILL');
  await once(child, 'exit');
  await stopServer(child);
  assert.equal(child.signalCode, 'SIGKILL');
});

const evidence = (pid) => spawnSync('sh', ['evidence.sh'], { env: { ...process.env, PID: pid }, encoding: 'utf8', timeout: 30_000 });

test('원고의 증거 스크립트와 실습의 스크립트가 같다', () => {
  const book = readFileSync('/book/14-diagnosis.json', 'utf8');
  assert.ok(book.includes(JSON.stringify(readFileSync('evidence.sh', 'utf8').trimEnd())));
});

test('없는 PID면 증거를 남기지 않고 실패한다', () => {
  const run = evidence('999999');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /999999 없음/);
  assert.deepEqual(readdirSync('/evidence'), []);
});

test('막힌 서버의 대기열, 넘친 횟수, 스레드의 CPU 시간을 두 번 남긴다', async () => {
  const child = await startServer({});
  try {
    child.send({ block: 12_000 });
    await once(child, 'message');
    assert.equal(evidence(String(child.pid)).status, 0);
  } finally {
    await stopServer(child);
  }
  const saved = readFileSync(`/evidence/${readdirSync('/evidence')[0]}`, 'utf8');
  const main = saved.split('\n').filter((line) => line.startsWith(`${child.pid} (`)).map((line) => line.split(') ')[1].split(' '));
  assert.equal(main.length, 2);
  const ticks = main.map((columns) => Number(columns[11]) + Number(columns[12]));
  assert.ok(ticks[1] - ticks[0] > 900, '10초 동안 CPU를 90% 넘게 썼다');
  assert.equal(saved.match(/^TcpExt: .*ListenOverflows/gm).length, 2);
  assert.equal(saved.match(/:0BB8 00000000:0000 0A/g).length, 2);
});

test('fd 한도를 걸지 못하면 다른 한도로 재지 않고 멈춘다', async () => {
  await assert.rejects(startServer({ files: 'wrong' }), /준비되기 전에 끝남/);
});

test('대기열이 차면 연결이 맺어지지 않고, 대기열을 늘리면 맺어진다', async () => {
  const full = await runCase(CASES['루프 막힘, 연결 600개']);
  assert.equal(full.connect, '시간 초과');
  assert.equal(full.queue, 512);
  const larger = await runCase(CASES['루프 막힘, 연결 600개, 대기열 1024']);
  assert.equal(larger.connect, '맺음');
  assert.equal(larger.answer, '시간 초과');
});

test('듣는 프로세스가 없으면 바로 거절된다', async () => {
  assert.equal((await runCase(CASES['듣는 프로세스 없음'])).connect, 'ECONNREFUSED');
});
