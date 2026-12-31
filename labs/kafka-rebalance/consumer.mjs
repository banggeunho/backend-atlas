// 파티션을 받고 내려놓을 때마다 부모(scenes.mjs)에게 알리는 컨슈머
import { kafkaOf, sleep } from '../kafka-common/client.mjs';
import { tell } from '../kafka-common/worker.mjs';

const { client = 'confluent', topic, raw = {}, interval = 5000, slow = 15, session = 6000 } = JSON.parse(process.argv[2]);
const isKafkajs = client === 'kafkajs';
const ASSIGNED = -175;
const numbers = (partitions) => partitions.map(({ partition }) => partition).sort();
const held = new Set();
// 지금 가진 파티션의 수를 함께 알린다.
const took = (partitions) => { partitions.forEach((n) => held.add(n)); tell('took', partitions); tell('has', held.size); };
const gave = (partitions) => { partitions.forEach((n) => held.delete(n)); tell('gave', partitions); tell('has', held.size); };
const isNew = raw['group.protocol'] === 'consumer';
const logger = { setLogLevel() {}, namespace() { return this; }, debug() {}, info() {}, warn() {}, error: (message) => tell('error', String(message).slice(0, 400)) };

const makeConfluent = () => kafkaOf('confluent', { logger }).consumer({
  kafkaJS: { groupId: topic, fromBeginning: true, autoCommitInterval: interval, ...(isNew ? {} : { sessionTimeout: session, heartbeatInterval: 300 }) }, ...raw,
  rebalance_cb: (error, partitions) => (error.code === ASSIGNED ? took : gave)(numbers(partitions)),
});
// kafkajs는 다시 나누기를 시작할 때 가진 것을 모두 내려놓는다.
const makeKafkajs = () => {
  const consumer = kafkaOf('kafkajs').consumer({ groupId: topic, sessionTimeout: session, heartbeatInterval: 300, rebalanceTimeout: 3000 });
  consumer.on(consumer.events.REBALANCING, () => gave([...held]));
  consumer.on(consumer.events.GROUP_JOIN, ({ payload }) => { held.clear(); took(payload.memberAssignment[topic] ?? []); });
  return consumer;
};
const consumer = isKafkajs ? makeKafkajs() : makeConfluent();
const leave = async () => { await consumer.disconnect(); process.exit(0); };

await consumer.connect();
await consumer.subscribe({ topic, ...(isKafkajs ? { fromBeginning: true } : {}) });
await consumer.run({ ...(isKafkajs ? { autoCommitInterval: interval } : {}), eachMessage: async ({ partition, message }) => {
  const from = Date.now();
  await sleep(slow);
  tell('done', `${partition}:${message.offset}`);
  tell('span', { from, to: Date.now() });
} });
tell('running');
process.on('SIGTERM', leave);
