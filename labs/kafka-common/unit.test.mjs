// Docker와 브로커 없이 도는 시험. 차례를 기다리지 않고 바로 실행해도 된다.
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { test } from 'node:test';
import { openBridge } from './bridge.mjs';
import { API, createMatcher, createSplitter } from './frames.mjs';
import { parseReport, readMemory, startLab } from './lab.mjs';
import { brokerEnv, checkOptions, controllerEnv, describeBrokers, envName } from './settings.mjs';
import { createInbox, startWorker } from './worker.mjs';

const NAME = 'node-kafka-unit';
const FIXTURE = new URL('./worker-fixture.mjs', import.meta.url);
const frame = (...parts) => {
  const body = Buffer.concat(parts);
  const size = Buffer.alloc(4);
  size.writeInt32BE(body.length);
  return Buffer.concat([size, body]);
};
const int16 = (n) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const int32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const requestOf = (api, id, body = '') => frame(int16(API[api]), int16(9), int32(id), Buffer.from(body));
const responseOf = (id, body = '') => frame(int32(id), Buffer.from(body));

test('설정 이름을 이미지의 환경 변수로 바꾼다', () => {
  assert.equal(envName('log.segment.bytes'), 'KAFKA_LOG_SEGMENT_BYTES');
  assert.equal(envName('a_b.c-d'), 'KAFKA_A__B_C___D');
});

test('브로커마다의 설정이 공통 설정을 이기고, undefined는 제품의 기본값으로 돌린다', () => {
  const [one, two] = describeBrokers({ brokers: [{}, { memory: 100, settings: { 'num.io.threads': 4 } }], memory: 120, settings: { 'num.io.threads': 3, 'background.threads': undefined } });
  assert.deepEqual([one.memory, two.memory, one.settings['num.io.threads'], two.settings['num.io.threads']], [120, 100, 3, 4]);
  assert.equal('background.threads' in one.settings, false);
});

test('내부 토픽의 복제 수는 브로커 수를 따른다', () => {
  const [one] = describeBrokers({ brokers: 1 });
  const three = describeBrokers({ brokers: 3 });
  assert.equal(one.settings['offsets.topic.replication.factor'], 1);
  assert.equal(three[2].settings['transaction.state.log.min.isr'], 2);
  const env = brokerEnv(three[2]);
  assert.equal(env.KAFKA_CONTROLLER_QUORUM_VOTERS, '1@b1:9093,2@b2:9093,3@b3:9093');
  assert.match(env.KAFKA_ADVERTISED_LISTENERS, /PLAINTEXT:\/\/b3:9092,BRIDGE:\/\/127\.0\.0\.1:19093/);
});

test('컨트롤러를 따로 두면 브로커는 컨트롤러를 겸하지 않는다', () => {
  const env = brokerEnv(describeBrokers({ brokers: 3, controller: { memory: 90 } })[0]);
  assert.deepEqual([env.KAFKA_PROCESS_ROLES, env.KAFKA_CONTROLLER_QUORUM_VOTERS], ['broker', '100@c1:9093']);
  assert.doesNotMatch(env.KAFKA_LISTENERS, /CONTROLLER/);
  const own = controllerEnv({ memory: 90 });
  assert.deepEqual([own.KAFKA_PROCESS_ROLES, own.KAFKA_LISTENERS, own.KAFKA_OPTS], ['controller', 'CONTROLLER://:9093', '-Xmx48m']);
});

test('복제만 막을 수 있게 하면 브로커 사이의 주소가 앱 컨테이너를 가리킨다', () => {
  const env = brokerEnv(describeBrokers({ brokers: 3, replicaBridge: true })[1]);
  assert.equal(env.KAFKA_INTER_BROKER_LISTENER_NAME, 'REPLICA');
  assert.match(env.KAFKA_ADVERTISED_LISTENERS, /REPLICA:\/\/app:19192/);
  assert.match(env.KAFKA_LISTENERS, /REPLICA:\/\/:9095,CONTROLLER/);
});

test('힙은 이미지마다 다른 변수로 넘긴다', () => {
  const heapOf = (kind) => brokerEnv(describeBrokers({ kind, heap: 96 })[0]);
  assert.equal(heapOf('native').KAFKA_OPTS, '-Xmx96m');
  assert.equal(heapOf('jvm').KAFKA_HEAP_OPTS, '-Xmx96m -Xms96m');
});

test('규칙을 어기면 거절한다', () => {
  const check = (options) => checkOptions({ name: NAME, appMemory: 160, ...options }, describeBrokers(options));
  assert.throws(() => check({ name: 'kafka-foo' }), /node-kafka-/);
  assert.throws(() => check({ brokers: 4, memory: 64 }), /1~3대/);
  assert.throws(() => check({ kind: 'redpanda' }), /모르는 이미지/);
  assert.throws(() => check({ memory: 353 }), /513MiB/);
  assert.throws(() => check({ memory: 256, db: { memory: 100 } }), /516MiB/);
  assert.doesNotThrow(() => check({ memory: 352 }));
});

// 명령을 적어 두고 정한 자리에서 실패하는 Docker 대역.
const fakeDocker = (failOn = () => false) => {
  const calls = [];
  const docker = (...args) => {
    calls.push(args);
    if (failOn(args)) throw new Error('일부러 낸 실패');
    if (args[0] === 'logs') return 'Kafka Server started';
    return args[0] === 'create' || args[1] === 'create' ? `id-${calls.length}` : '1';
  };
  const removed = () => calls.filter(([a, b]) => a === 'rm' || (a === 'network' && b === 'rm')).map((args) => args.at(-1));
  const made = () => calls.map((args, i) => [args, `id-${i + 1}`]).filter(([args]) => args.includes('create')).map(([, id]) => id);
  return { docker, calls, removed, made };
};
const noCheck = () => {};

test('끝나면 만든 것을 모두, 만든 ID로 지운다', async () => {
  const fake = fakeDocker();
  const lab = await startLab({ name: NAME, brokers: 2, memory: 100, db: { memory: 64 } }, { docker: fake.docker, check: noCheck });
  assert.deepEqual(fake.removed(), []);
  lab.stop();
  assert.equal(fake.made().length, 5);
  assert.deepEqual(fake.removed(), fake.made().reverse());
});

test('띄우다 실패해도 그때까지 만든 것을 지운다', async () => {
  const fake = fakeDocker((args) => args[0] === 'start');
  await assert.rejects(startLab({ name: NAME }, { docker: fake.docker, check: noCheck }), /일부러/);
  assert.deepEqual(fake.removed(), fake.made().reverse());
});

test('없는 동작과 없는 브로커는 거절하고, 망에 다시 붙일 때 이름을 돌려준다', async () => {
  const fake = fakeDocker();
  const lab = await startLab({ name: NAME }, { docker: fake.docker, check: noCheck });
  await assert.rejects(lab.act('explode'), /할 수 없는/);
  await assert.rejects(lab.act('kill', 2), /할 수 없는/);
  await lab.act('join');
  assert.ok(fake.calls.at(-1).join(' ').startsWith('network connect --alias b1'));
  lab.stop();
});

test('시간 제한과 실패를 구분해 알린다', () => {
  const ended = { code: 0, timedOut: false, out: '기록\n{"n":1}\n', err: '', label: 'x' };
  assert.deepEqual(parseReport(ended), { n: 1 });
  assert.throws(() => parseReport({ ...ended, code: 1, err: '까닭' }), /1\(으\)로 끝남[\s\S]*까닭/);
  assert.throws(() => parseReport({ ...ended, code: 143, timedOut: true }), /시간 제한/);
});

test('페이지 캐시를 뺀 메모리를 낸다', () => {
  const m = 1024 ** 2;
  assert.deepEqual(readMemory(`current ${300 * m}\npeak ${310 * m}\nanon ${180 * m}\nfile ${100 * m}`), { current: 300, peak: 310, anon: 180, file: 100, used: 200 });
});

test('어디서 잘려 와도 프레임을 온전히 나눈다', () => {
  const all = Buffer.concat([requestOf('Produce', 1, 'abc'), requestOf('Fetch', 2)]);
  for (let at = 0; at <= all.length; at += 1) {
    const split = createSplitter();
    const frames = [...split(all.subarray(0, at)), ...split(all.subarray(at))];
    assert.deepEqual(frames.map((f) => f.length), [15, 12]);
  }
});

test('응답을 상관 번호로 요청과 짝짓는다', () => {
  const matcher = createMatcher();
  matcher.request(requestOf('Produce', 7));
  matcher.request(requestOf('OffsetCommit', 8));
  assert.deepEqual([matcher.response(responseOf(8)), matcher.response(responseOf(7)), matcher.response(responseOf(7))], ['OffsetCommit', 'Produce', undefined]);
});

// 요청을 받으면 같은 상관 번호로 답하는 가짜 브로커.
const openFakeBroker = async () => {
  const received = [];
  const server = net.createServer((socket) => {
    const split = createSplitter();
    socket.on('error', () => {}).on('data', (chunk) => split(chunk).forEach((request) => { received.push(request.readInt32BE(8)); socket.write(responseOf(request.readInt32BE(8))); }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { received, target: { host: '127.0.0.1', port: server.address().port }, close: () => server.close() };
};
const openFakeClient = async ({ address }) => {
  const socket = net.connect(Number(address.split(':')[1]), '127.0.0.1');
  await once(socket, 'connect');
  const [split, got] = [createSplitter(), []];
  socket.on('error', () => {}).on('data', (chunk) => split(chunk).forEach((f) => got.push(f.readInt32BE(4))));
  return { socket, got };
};
const settle = () => new Promise((resolve) => { setTimeout(resolve, 60); });

test('프록시는 고른 응답만 정한 횟수만큼 버린다', async (t) => {
  const broker = await openFakeBroker();
  const bridge = await openBridge({ target: broker.target, port: 0 });
  const client = await openFakeClient(bridge);
  t.after(() => { client.socket.destroy(); bridge.close(); broker.close(); });
  const rule = bridge.dropResponse('Produce');
  [['Produce', 1], ['Fetch', 2], ['Produce', 3]].forEach(([api, id]) => client.socket.write(requestOf(api, id)));
  await settle();
  assert.deepEqual([broker.received, client.got, rule.hit], [[1, 2, 3], [2, 3], 1]);
  bridge.dropRequest('Produce');
  client.socket.write(requestOf('Produce', 4));
  client.socket.write(requestOf('Fetch', 5));
  await settle();
  assert.deepEqual([broker.received, client.got], [[1, 2, 3, 5], [2, 3, 5]]);
  assert.throws(() => bridge.dropResponse('Nope'), /모르는 요청/);
});

test('cut을 주면 응답을 버리고 연결을 끊고, refuse 뒤에는 새 연결을 받지 않는다', async (t) => {
  const broker = await openFakeBroker();
  const bridge = await openBridge({ target: broker.target, port: 0 });
  t.after(() => { bridge.close(); broker.close(); });
  const client = await openFakeClient(bridge);
  bridge.dropResponse('Produce', { cut: true });
  client.socket.write(requestOf('Produce', 1));
  await once(client.socket, 'close');
  assert.deepEqual([broker.received, client.got], [[1], []]);
  bridge.refuse();
  await assert.rejects(openFakeClient(bridge), { code: 'ECONNREFUSED' });
  await bridge.accept();
  (await openFakeClient(bridge)).socket.destroy();
});

test('늦게 물어도 먼저 온 소식을 받는다', async () => {
  const inbox = createInbox();
  inbox.put({ type: 'got', value: 1 });
  const later = inbox.take('got', (n) => n === 2);
  inbox.put({ type: 'got', value: 2 });
  assert.deepEqual([await inbox.take('got'), await later], [1, 2]);
});

test('자식을 정한 자리에서 멈추고, 풀어 주거나 끝낸다', async () => {
  const passed = startWorker(FIXTURE);
  await passed.reached('before-commit');
  passed.go('before-commit');
  assert.equal(await passed.until('done'), 'ok');
  assert.deepEqual(await passed.exited, { code: 0, signal: null });
  const killed = startWorker(FIXTURE);
  await killed.reached('before-commit');
  assert.deepEqual(await killed.kill(), { code: null, signal: 'SIGKILL' });
  assert.deepEqual(killed.told('done'), []);
  await assert.rejects(killed.until('done'), /done 전에 끝남/);
});

test('자식이 답하지 않으면 정한 시간에 실패한다', async () => {
  const stuck = startWorker(FIXTURE, [], { limit: 300 });
  await assert.rejects(stuck.until('never'), /기다렸지만 되지 않음: never/);
  await stuck.kill();
});
