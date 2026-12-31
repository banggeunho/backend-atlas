// 실패를 정한 방식으로 다루는 정산 컨슈머. 부모(scenes.mjs)가 띄우고 죽인다.
import { kafkaOf } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { stopAt, tell } from '../kafka-common/worker.mjs';

const { topic, how, stop, downAt, downFor = 1500 } = JSON.parse(process.argv[2]);
const chapter = openChapter('kafka/10-poison-messages');
const isBadMessage = (error) => error instanceof RangeError || error instanceof SyntaxError;
let downUntil;

// 정한 메시지를 처음 받을 때부터 잠깐 DB가 멈춘 것처럼 실패한다.
const settle = async ({ id, amount, state }) => {
  if (id === downAt) downUntil ??= Date.now() + downFor;
  if (Date.now() < (downUntil ?? 0)) throw new Error('DB 연결 실패');
  if (amount < 0) throw new RangeError('금액이 음수');
  tell('done', { id, state, at: Date.now() });
};

const kafka = kafkaOf().producer({ kafkaJS: { idempotent: true } });
await kafka.connect();
const producer = { send: (record) => kafka.send({ ...record, topic: `${topic}.dlq` }) };
const { sendToDlq } = await chapter.evaluate('DLQ로 옮기기', { producer }, ['sendToDlq']);
const { handle } = await chapter.evaluate('오류를 갈라서 처리하는 핸들러', { settle, isBadMessage, sendToDlq, WAIT_MS: 500 }, ['handle']);
const { retry } = await chapter.evaluate('때가 될 때까지 멈추는 재시도 컨슈머', { settle }, ['retry']);

const consumer = kafkaOf().consumer({ kafkaJS: { groupId: topic, fromBeginning: true, autoCommit: !stop, autoCommitInterval: 200, sessionTimeout: 6000, heartbeatInterval: 300 } });
const commit = ({ partition, message }) => consumer.commitOffsets([{ topic, partition, offset: String(Number(message.offset) + 1) }]);
const plain = ({ message }) => settle(JSON.parse(message.value));
const movedLater = async (context, work) => {
  if (!context.message.headers?.['retry-at']) return work(context);
  return retry(context);
};
const ways = {
  again: plain,
  skip: (context) => plain(context).catch(() => {}),
  all: (context) => plain(context).catch((error) => sendToDlq(context, error)),
  split: handle,
  retry,
  // 때가 안 됐으면 멈추기만 하고 정상으로 돌아온다.
  returns: (context) => retry(context).catch(() => {}),
  // 처음 받은 결제 완료는 실패해 재시도 토픽으로 간다.
  moves: (context) => movedLater(context, async ({ message }) => {
    const order = JSON.parse(message.value);
    if (order.state !== '결제 완료') return settle(order);
    await kafka.send({ topic: `${topic}.retry`, messages: [{ key: message.key, value: message.value, headers: { 'retry-at': String(Date.now() + 2000) } }] });
  }),
  moveThenCommit: async (context) => { await handle(context); await stopAt(stop); await commit(context); },
  commitThenMove: async (context) => { await commit(context); await stopAt(stop); await handle(context); },
};
const eachMessage = (context) => {
  tell('got', Number(context.message.offset));
  return ways[how](context);
};

await consumer.connect();
await consumer.subscribe({ topics: how === 'moves' ? [topic, `${topic}.retry`] : [topic] });
await consumer.run({ eachMessage });
tell('running');
process.on('SIGTERM', async () => { await consumer.disconnect(); process.exit(0); });
