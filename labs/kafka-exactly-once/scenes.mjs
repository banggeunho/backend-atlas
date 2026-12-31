// 읽고 다시 보내는 한 바퀴를 자리마다 끊고, 토픽과 DB에 남은 것을 센다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import pg from 'pg';
import { committedOf, createTopic, kafkaOf, offsetsOf, outcome, readAll, report, sleep, waitUntil } from '../kafka-common/client.mjs';
import { openBridge } from '../kafka-common/bridge.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const db = new pg.Client();
await db.connect();
const start = (options) => startWorker(new URL('./settle.mjs', import.meta.url), [JSON.stringify(options)], { limit: 50_000 });
const send = async (topic, values) => {
  const producer = kafkaOf().producer({ kafkaJS: { acks: -1 } });
  await producer.connect();
  await producer.send({ topic, messages: values.map((value) => ({ value })) });
  await producer.disconnect();
};
const prepare = async (topic, orders = ['900001']) => {
  await createTopic(topic);
  await createTopic(`${topic}.out`);
  await db.query('CREATE TABLE IF NOT EXISTS settlements (topic text, order_id text)');
  await send(topic, orders);
};
const countOf = async (topic, isolation) => (await readAll(`${topic}.out`, { isolation })).length;
const rowsOf = async (topic) => Number((await db.query('SELECT count(*) FROM settlements WHERE topic = $1', [topic])).rows[0].count);

// 정한 자리에서 죽이고 다시 띄운다.
const die = async (stop, how = 'transaction') => {
  const topic = `die-${how}-${stop}`;
  await prepare(topic);
  const first = start({ topic, stop, how });
  await first.reached(stop);
  await first.kill();
  const second = start({ topic, how });
  await second.until('running');
  await (stop === 'committed' ? sleep(9000) : second.until('ok'));
  await second.kill('SIGTERM');
  return { committed: await countOf(topic, 'read_committed'), all: await countOf(topic, 'read_uncommitted'), rows: await rowsOf(topic) };
};
const reader = async (topic, options = {}, client = 'confluent') => {
  const isKafkajs = client === 'kafkajs';
  const got = [];
  const groupId = `reader-${client}-${Object.keys(options).length}`;
  const consumer = isKafkajs ? kafkaOf('kafkajs').consumer({ groupId, ...options }) : kafkaOf().consumer({ kafkaJS: { groupId, fromBeginning: true, ...options } });
  await consumer.connect();
  await consumer.subscribe({ topic, ...(isKafkajs ? { fromBeginning: true } : {}) });
  await consumer.run({ eachMessage: async ({ message }) => { got.push({ value: String(message.value), at: Date.now() }); } });
  return { got, close: () => consumer.disconnect() };
};
// 트랜잭션을 연 채 끝난 뒤, 뒤에 놓인 메시지를 언제 읽는지 본다.
const open = async (end) => {
  const topic = `open-${end}`;
  await prepare(topic);
  const first = start({ topic, stop: 'sent', timeout: 8000 });
  await first.reached('sent');
  const readers = end === 'SIGKILL' ? { confluent: await reader(`${topic}.out`), kafkajs: await reader(`${topic}.out`, {}, 'kafkajs'), all: await reader(`${topic}.out`, { readUncommitted: true }) } : { confluent: await reader(`${topic}.out`) };
  await send(`${topic}.out`, ['뒤의 메시지']);
  await sleep(1500);
  const early = Object.fromEntries(Object.entries(readers).map(([name, { got }]) => [name, got.length]));
  const from = Date.now();
  await first.kill(end === 'again' ? 'SIGKILL' : end);
  const again = end === 'again' && start({ topic, timeout: 8000 });
  const last = () => readers.confluent.got.find(({ value }) => value === '뒤의 메시지');
  await waitUntil(last, '뒤의 메시지', 40_000);
  const took = last().at - from;
  await sleep(1000);
  const seen = Object.fromEntries(Object.entries(readers).map(([name, { got }]) => [name, got.map(({ value }) => value)]));
  if (again) await again.kill();
  await Promise.all(Object.values(readers).map(({ close }) => close()));
  return { early, took, seen };
};

// 첫 합계를 보내다 실패해 취소한다. 오류를 다시 던질 때와 삼킬 때를 견준다.
const cancel = async (swallow) => {
  const topic = `cancel-${swallow}`;
  await prepare(topic, ['900001', '900002']);
  const worker = start({ topic, failOnce: true, swallow });
  await worker.until('ok', (offset) => offset === 1);
  await sleep(500);
  await worker.kill('SIGTERM');
  return { got: worker.told('got'), out: (await readAll(`${topic}.out`, { isolation: 'read_committed' })).map(({ value }) => value) };
};
// 확정 요청의 응답만 버린다. 프로세스는 결과를 모른 채 끝나고 다시 뜬다.
const lostAnswer = async () => {
  const topic = 'lost-answer';
  await prepare(topic);
  const bridge = await openBridge();
  const rule = bridge.dropResponse('EndTxn', { times: 100 });
  const first = start({ topic, servers: [bridge.address] });
  await first.until('unsure');
  await first.exited;
  const [dropped, committed] = [rule.hit, await countOf(topic, 'read_committed')];
  bridge.close();
  const second = start({ topic });
  await second.until('running');
  await sleep(9000);
  await second.kill('SIGTERM');
  return { dropped, committed, again: second.told('got'), last: await countOf(topic, 'read_committed'), rows: await rowsOf(topic) };
};

const scenes = {
  cancel: async () => ({ thrown: await cancel(false), swallowed: await cancel(true) }),
  lostAnswer,
  die: async () => {
    const [db1, sent, offsets, committed] = await Promise.all(['db', 'sent', 'offsets', 'committed'].map((stop) => die(stop)));
    return { db: db1, sent, offsets, committed };
  },
  plain: () => die('sent', 'plain'),
  open: async () => { const [term, kill, again] = await Promise.all([open('SIGTERM'), open('SIGKILL'), open('again')]); return { term, kill, again }; },
  // 멈춘 옛 주인이 다른 ID로 확정하려 한다. 그 사이 새 주인이 같은 메시지를 처리했다.
  zombie: async () => {
    const topic = 'zombie';
    await prepare(topic);
    const old = start({ topic, id: 'one', stop: 'sent', timeout: 60_000 });
    await old.reached('sent');
    process.kill(old.pid, 'SIGSTOP');
    const next = start({ topic, id: 'two' });
    await next.until('ok');
    process.kill(old.pid, 'SIGCONT');
    old.go('sent');
    const failed = await old.until('failed');
    await waitUntil(() => old.told('aborted').length, '취소함');
    await sleep(500);
    await Promise.all([old.kill(), next.kill('SIGTERM')]);
    return { failed, committed: await countOf(topic, 'read_committed'), rows: await rowsOf(topic) };
  },
  // 같은 ID의 새 프로듀서가 옛것을 밀어낸다. 확정 표시가 번호를 차지하는 것도 본다.
  fence: async () => {
    const topic = 'fence';
    await createTopic(topic);
    const make = async () => { const producer = kafkaOf().producer({ kafkaJS: { transactionalId: topic, idempotent: true, maxInFlightRequests: 1 } }); await producer.connect(); return producer; };
    const old = await make();
    const late = await old.transaction();
    await late.send({ topic, messages: [{ value: '옛것' }] });
    const fresh = await make();
    for (const value of ['가', '나', '다']) {
      const tx = await fresh.transaction();
      await tx.send({ topic, messages: [{ value }] });
      await tx.commit();
    }
    const rejected = await outcome(late.commit());
    const records = await readAll(topic, { isolation: 'read_committed' });
    const plain = await reader(topic);
    await waitUntil(() => plain.got.length === 3, '셋을 읽음');
    await plain.close();
    return { rejected, offsets: records.map(({ offset, value }) => [offset, value]), end: (await offsetsOf(topic))[0].high, committed: (await committedOf('reader-confluent-0', topic))[0] };
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
