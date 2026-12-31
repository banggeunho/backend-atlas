// 정한 만큼 느리게 처리하는 컨슈머. 처리를 끝내면 저장한 것으로 치고 부모(scenes.mjs)에게 알린다.
import { kafkaOf, sleep } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { tell } from '../kafka-common/worker.mjs';

const { client = 'confluent', topic, mode = 'message', limit, session = 1500, batch, each = 0, slowAt, slow = 0, blocks = false } = JSON.parse(process.argv[2]);
const isKafkajs = client === 'kafkajs';
const numberOf = (message) => Number(message.offset);
// 이벤트 루프를 놓지 않고 계산만 하는 처리
const block = (ms) => { const until = Date.now() + ms; while (Date.now() < until); };
const costOf = (message) => (numberOf(message) === slowAt ? slow : each);

const work = async (message) => {
  tell('got', numberOf(message));
  await (blocks ? block : sleep)(costOf(message));
  tell('saved', numberOf(message));
};
const onRebalance = (error, partitions) => tell('rebalance', { code: error.code, partitions: partitions.length });
const isAuto = ['auto', 'manuscript', 'heartbeat'].includes(mode);
const makers = {
  confluent: () => kafkaOf().consumer({
    kafkaJS: { groupId: topic, fromBeginning: true, autoCommit: isAuto, autoCommitInterval: 200, sessionTimeout: session, heartbeatInterval: 300 },
    'max.poll.interval.ms': limit, rebalance_cb: onRebalance, ...(batch ? { 'js.consumer.max.batch.size': batch } : {}),
  }),
  kafkajs: () => kafkaOf('kafkajs').consumer({ groupId: topic, sessionTimeout: session, heartbeatInterval: 300, rebalanceTimeout: limit, retry: { retries: 1, initialRetryTime: 50 } }),
};
const consumer = makers[client]();
const commit = async (partition, last) => {
  const offset = String(numberOf(last) + 1);
  await consumer.commitOffsets([{ topic, partition, offset }]).then(() => tell('committed', Number(offset)), (error) => { tell('refused', (error.cause ?? error).type ?? error.message); throw error; });
};
const handlers = {
  message: { eachMessage: async ({ partition, message }) => { await work(message); await commit(partition, message); } },
  batch: { eachBatch: async ({ batch: { partition, messages } }) => {
    tell('batch', messages.length);
    for (const message of messages) await work(message);
    await commit(partition, messages.at(-1));
  } },
  auto: { eachBatch: async ({ batch: { messages } }) => { for (const message of messages) await work(message); } },
  heartbeat: { eachBatch: async ({ batch: { messages }, heartbeat }) => { for (const message of messages) { await work(message); await heartbeat(); } } },
};

await consumer.connect();
// 공개 API의 commitOffsets는 브로커의 답을 알려 주지 않아, 안쪽 클라이언트가 받는 답을 엿듣는다.
if (!isKafkajs) consumer._getInternalClient().on('offset.commit', (error) => tell('answer', error?.code ?? 0));
await consumer.subscribe({ topic, ...(isKafkajs ? { fromBeginning: true } : {}) });
// 원고의 핸들러를 그대로 쓴다.
const runManuscript = () => openChapter('kafka/07-group-membership').evaluate('묶음의 중간까지 표시하는 핸들러', { consumer, settle: work });
const run = () => consumer.run({ ...(isKafkajs ? { autoCommit: isAuto, autoCommitInterval: 200 } : {}), ...handlers[mode] });
await (mode === 'manuscript' ? runManuscript() : run());
tell('running');
