// 고장 하나를 지닌 컨슈머. 처리한 메시지의 번호를 부모에게 알린다: consumer.mjs <토픽> <고장>
import { kafkaOf, sleep } from '../kafka-common/client.mjs';
import { tell } from '../kafka-common/worker.mjs';

const [topic, fault] = process.argv.slice(2);
const spin = (ms) => { for (const until = Date.now() + ms; Date.now() < until;); };
const faults = {
  none: {},
  // 묶음 하나에 5초쯤 걸리는데, 다음 묶음을 청할 때까지의 제한은 그보다 짧다.
  kicked: { session: 1500, unit: 'batch', config: { 'max.poll.interval.ms': 1500, 'js.consumer.max.batch.size': 8 }, work: () => sleep(600) },
  poison: { work: async ({ value }) => { if (String(value) === 'bad') throw new Error('읽지 못하는 메시지'); } },
  uncommitted: { autoCommit: false },
  blocked: { work: async () => spin(150) },
};
const { config = {}, session = 6000, unit = 'message', autoCommit = true, work = async () => {} } = faults[fault];
const consumer = kafkaOf().consumer({ kafkaJS: { groupId: topic, fromBeginning: true, autoCommit, autoCommitInterval: 500, sessionTimeout: session, heartbeatInterval: 300 }, ...config });
await consumer.connect();
await consumer.subscribe({ topic });
const handle = async (partition, message) => {
  await work(message);
  tell('done', `${partition}:${message.offset}`);
};
const runs = {
  message: { eachMessage: ({ partition, message }) => handle(partition, message) },
  batch: { eachBatch: async ({ batch: { partition, messages } }) => { for (const message of messages) await handle(partition, message); } },
};
await consumer.run(runs[unit]);
