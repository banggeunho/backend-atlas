// 읽고, DB에 쓰고, 합계를 다시 보내는 정산 컨슈머. 부모(scenes.mjs)가 정한 자리에서 멈추고 죽인다.
import pg from 'pg';
import { kafkaOf } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { stopAt, tell } from '../kafka-common/worker.mjs';

const { topic, id = topic, stop, how = 'transaction', timeout = 10_000, servers, failOnce, swallow } = JSON.parse(process.argv[2]);
const pause = async (point) => { if (point === stop) await stopAt(point); };
const db = new pg.Client();
await db.connect();
// 한 건을 DB에 적고, 다시 보낼 합계를 돌려준다.
const settle = async ({ offset, value }) => {
  tell('got', Number(offset));
  await db.query('INSERT INTO settlements (topic, order_id) VALUES ($1, $2)', [topic, String(value)]);
  await pause('db');
  return `합계 ${value}`;
};

const inTransaction = how === 'transaction';
const kafka = kafkaOf('confluent', servers && { brokers: servers }).producer({ kafkaJS: inTransaction ? { transactionalId: id, idempotent: true, maxInFlightRequests: 1, transactionTimeout: timeout } : { idempotent: true } });
await kafka.connect();
let open;
let mustFail = failOnce;
const failFirst = () => {
  if (!mustFail) return;
  mustFail = false;
  throw new Error('첫 합계를 보내지 못함');
};
const producer = {
  transaction: async () => {
    open = await kafka.transaction();
    const tx = open;
    return {
      send: async (record) => { failFirst(); await tx.send({ ...record, topic: `${topic}.out` }); await pause('sent'); },
      sendOffsets: async (offsets) => { await tx.sendOffsets({ ...offsets, consumer }); await pause('offsets'); },
      commit: async () => { await tx.commit(); open = undefined; await pause('committed'); },
      abort: async () => { tell('aborted'); await tx.abort().catch((error) => tell('abort-failed', error.message)); open = undefined; },
    };
  },
};
const consumer = kafkaOf().consumer({ kafkaJS: { groupId: topic, fromBeginning: true, autoCommit: false, sessionTimeout: 6000, heartbeatInterval: 300 } });
await consumer.connect();
await consumer.subscribe({ topic });

// 확정됐는지 모르는 채로 취소하지 않고, 프로세스를 끝내 다시 띄운다.
const restart = (error) => { tell('unsure', error.code); process.exit(1); };
const failing = (eachMessage) => async (context) => {
  try {
    await eachMessage(context);
    tell('ok', Number(context.message.offset));
  } catch (error) {
    tell('failed', { name: error.name, type: error.type, code: error.code, message: error.message });
    if (swallow) return;
    throw error;
  }
};
const ways = {
  transaction: () => openChapter('kafka/11-exactly-once').evaluate('읽고 다시 보내는 일을 한 트랜잭션으로', {
    producer, settle, restart, consumer: { run: ({ eachMessage }) => consumer.run({ eachMessage: failing(eachMessage) }) },
  }),
  plain: () => consumer.run({
    eachMessage: async ({ partition, message }) => {
      await kafka.send({ topic: `${topic}.out`, messages: [{ value: await settle(message) }] });
      await pause('sent');
      await consumer.commitOffsets([{ topic, partition, offset: String(Number(message.offset) + 1) }]);
      tell('ok', Number(message.offset));
    },
  }),
};
await ways[how]();
tell('running');
// 열린 트랜잭션을 취소하고 나간다.
process.on('SIGTERM', async () => { await open?.abort(); process.exit(0); });
