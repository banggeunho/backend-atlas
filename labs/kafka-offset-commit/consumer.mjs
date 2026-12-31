// 정한 자리에서 멈추는 컨슈머. 부모(scenes.mjs)가 띄우고 죽인다.
import { confluent, kafkaOf, sleep } from '../kafka-common/client.mjs';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { stopAt, tell } from '../kafka-common/worker.mjs';

const { client = 'confluent', topic, how, stop, interval } = JSON.parse(process.argv[2]);
const isKafkajs = client === 'kafkajs';
const timing = { sessionTimeout: 1500, heartbeatInterval: 300 };
const numberOf = (message) => Number(message.offset);
const pause = async (point, message) => { if (stop === `${point}:${message.offset}`) await stopAt(stop); };

// 메일 한 통을 보내는 일. 보내기 직전과 직후에 멈출 수 있다.
const handle = async (message) => {
  tell('got', numberOf(message));
  await pause('before', message);
  tell('done', numberOf(message));
  await pause('after', message);
};
const failing = async (message) => {
  tell('got', numberOf(message));
  if (message.offset === '2') throw new Error('메일 서비스 오류');
  tell('done', numberOf(message));
  await pause('after', message);
};

const makeConsumer = (autoCommit) => {
  const auto = { autoCommit, ...(interval ? { autoCommitInterval: interval } : {}) };
  if (isKafkajs) return { consumer: kafkaOf('kafkajs').consumer({ groupId: topic, ...timing, retry: { retries: 1, initialRetryTime: 50 } }), subscribe: { fromBeginning: true }, run: auto };
  return { consumer: kafkaOf().consumer({ kafkaJS: { groupId: topic, fromBeginning: true, ...timing, ...auto } }), subscribe: {}, run: {} };
};
const start = async (autoCommit, eachMessage) => {
  const { consumer, subscribe, run } = makeConsumer(autoCommit);
  await consumer.connect();
  await consumer.subscribe({ topic, ...subscribe });
  await consumer.run({ ...run, eachMessage: (payload) => eachMessage(payload, consumer) });
  return consumer;
};
const commit = (consumer, { partition, message }) => consumer.commitOffsets([{ topic, partition, offset: String(BigInt(message.offset) + 1n) }]);

const handlerOf = async (name) => {
  const names = ['swallow', 'forget'];
  return (await openChapter('kafka/06-offset-commit').evaluate('실패를 끝난 것으로 만드는 두 핸들러', { sendMail: failing, log: { error() {} } }, names))[name];
};

const ways = {
  // 원고의 코드를 그대로 쓴다. import 줄, 주소, 토픽과 그룹, 제한 시간만 실습에 맞춘다.
  manuscript: async () => {
    const source = openChapter('kafka/06-offset-commit').codeOf('처리한 뒤에 커밋하는 컨슈머').replace(/^import[^;]+;/, '')
      .replaceAll('localhost:9092', 'b1:9092').replaceAll("'order-events'", `'${topic}'`).replace("groupId: 'mail',", `groupId: '${topic}', sessionTimeout: 1500, heartbeatInterval: 300,`);
    return (await evaluate(source, { confluent, sendMail: handle }, ['consumer'])).consumer;
  },
  after: () => start(false, async (payload, consumer) => { await handle(payload.message); await commit(consumer, payload); await pause('committed', payload.message); }),
  before: () => start(false, async (payload, consumer) => { await commit(consumer, payload); await handle(payload.message); }),
  auto: () => start(true, ({ message }) => handle(message)),
  never: () => start(false, ({ message }) => handle(message)),
  throws: () => start(true, ({ message }) => failing(message)),
  swallows: async () => start(true, await handlerOf('swallow')),
  forgets: async () => start(true, await handlerOf('forget')),
};

const consumer = await ways[how]();
tell('running');
process.on('message', async ({ type }) => {
  if (type !== 'leave') return;
  await consumer.disconnect();
  tell('left');
  await sleep(50);
  process.exit(0);
});
