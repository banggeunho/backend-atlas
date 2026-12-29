// lab.test.mjs가 컨테이너 안에서 실행하는 작은 프로그램.
import { openBridge } from './bridge.mjs';
import { committedOf, createTopic, host, kafkaOf, kafkajs, offsetsOf, outcome, readAll, report, sleep, waitUntil } from './client.mjs';
import { startWorker } from './worker.mjs';

const produce = async (kafka, options, topic, values) => {
  const producer = kafka.producer(options);
  await producer.connect();
  const sent = await outcome(producer.send({ topic, messages: values.map((value) => ({ key: '900001', value })) }));
  await producer.disconnect();
  return sent;
};
const valuesOf = async (topic) => (await readAll(topic)).map(({ value }) => value);

const modes = {
  async clients() {
    await createTopic('order-events', { partitions: 3 });
    await produce(kafkaOf(), {}, 'order-events', ['confluent']);
    await produce(kafkaOf('kafkajs'), { createPartitioner: kafkajs.Partitioners.DefaultPartitioner }, 'order-events', ['kafkajs']);
    const rows = await readAll('order-events');
    const ends = Object.values(await offsetsOf('order-events')).map(({ high }) => high);
    return { values: rows.map(({ value }) => value), partitions: new Set(rows.map(({ partition }) => partition)).size, ends: ends.sort() };
  },
  // 응답만 버리면 메시지는 남고 다시 보낸 것이 더해진다. 요청을 버리면 다시 보낸 것만 남는다.
  async bridge() {
    const bridge = await openBridge();
    const kafka = kafkaOf('confluent', { brokers: [bridge.address] });
    const result = {};
    for (const side of ['dropResponse', 'dropRequest']) {
      await createTopic(side);
      const rule = bridge[side]('Produce', { cut: true });
      const sent = await produce(kafka, {}, side, ['paid']);
      result[side] = { ok: sent.ok, hit: rule.hit, values: await valuesOf(side) };
    }
    return result;
  },
  async worker() {
    await createTopic('stock');
    await produce(kafkaOf(), {}, 'stock', ['0', '1']);
    const worker = startWorker(new URL(import.meta.url), ['consume']);
    await worker.reached('before-commit');
    const killed = await worker.kill();
    return { killed, got: worker.told('got'), committed: await committedOf('stock', 'stock') };
  },
  async consume() {
    const { stopAt, tell } = await import('./worker.mjs');
    const consumer = kafkaOf().consumer({ kafkaJS: { groupId: 'stock', fromBeginning: true, autoCommit: false } });
    await consumer.connect();
    await consumer.subscribe({ topic: 'stock' });
    await consumer.run({ eachMessage: async ({ message }) => { tell('got', message.value.toString()); await stopAt('before-commit'); } });
    await sleep(60_000);
  },
  async host() {
    await createTopic('kept');
    await produce(kafkaOf(), {}, 'kept', ['1']);
    await host('shutdown');
    await host('start');
    const values = await waitUntil(async () => (await outcome(valuesOf('kept'))).value, '다시 읽힘');
    return { values, unknown: (await outcome(host('explode'))).message };
  },
  async db() {
    const { default: pg } = await import('pg');
    const db = new pg.Client();
    await db.connect();
    return (await db.query('SELECT 1 AS n')).rows[0];
  },
  async broken() { throw new Error('일부러 낸 오류'); },
};
report(await modes[process.argv[2]]());
process.exit(0);
