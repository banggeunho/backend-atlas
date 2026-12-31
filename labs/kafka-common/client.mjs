// 두 클라이언트로 브로커에 붙고, 남은 것을 읽어 확인한다. Node.js 컨테이너 안에서 쓴다.
import { setTimeout as sleep } from 'node:timers/promises';
import confluent from '@confluentinc/kafka-javascript';
import kafkajs from 'kafkajs';
import { PORTS } from './settings.mjs';

export { confluent, kafkajs, sleep };
export const brokers = Array.from({ length: Number(process.env.BROKERS ?? 1) }, (_, i) => `b${i + 1}:${PORTS.plain}`);

// 마지막 줄에 결과를 적는다. 호스트의 lab.run()이 이 줄을 읽는다.
export const report = (value) => console.log(JSON.stringify(value));

const isMistake = (error) => [TypeError, ReferenceError, SyntaxError].some((type) => error instanceof type);
// 실패도 값으로 바꾼다. 실습 코드의 실수(TypeError 등)는 그대로 던진다.
export const outcome = async (promise) => {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    if (isMistake(error)) throw error;
    return { ok: false, name: error.name, type: error.type, code: error.code, message: error.message };
  }
};

export const waitUntil = async (check, what, limit = 30_000) => {
  const until = Date.now() + limit;
  while (Date.now() < until) {
    const found = await check();
    if (found) return found;
    await sleep(20);
  }
  throw new Error(`기다렸지만 되지 않음: ${what}`);
};

const quietLogger = () => ({ error() {}, warn() {}, info() {}, debug() {}, setLogLevel() {}, namespace() { return this; } });
const makers = {
  confluent: (options) => new confluent.KafkaJS.Kafka({ kafkaJS: { logger: quietLogger(), ...options } }),
  kafkajs: (options) => new kafkajs.Kafka({ logLevel: kafkajs.logLevel.NOTHING, ...options }),
};
export const kafkaOf = (client = 'confluent', options = {}) => makers[client]({ brokers, ...options });

export const withAdmin = async (work, kafka = kafkaOf()) => {
  const admin = kafka.admin();
  await admin.connect();
  try {
    return await work(admin);
  } finally {
    await admin.disconnect();
  }
};
export const createTopic = (topic, { partitions = 1, replicas = brokers.length, config = {} } = {}) => withAdmin((admin) => admin.createTopics({
  topics: [{ topic, numPartitions: partitions, replicationFactor: replicas, configEntries: Object.entries(config).map(([name, value]) => ({ name, value: String(value) })) }],
}));
// 커밋이 없으면 null이다. 두 클라이언트는 -1001이나 -1로 돌려준다.
export const committedOf = async (groupId, topic) => {
  const [found] = await withAdmin((admin) => admin.fetchOffsets({ groupId, topics: [topic] }));
  return Object.fromEntries((found?.partitions ?? []).map(({ partition, offset }) => [partition, Number(offset) < 0 ? null : Number(offset)]));
};
export const offsetsOf = async (topic, servers = brokers) => {
  const found = await withAdmin((admin) => admin.fetchTopicOffsets(topic), kafkaOf('confluent', { brokers: servers }));
  return Object.fromEntries(found.map(({ partition, low, high }) => [partition, { low: Number(low), high: Number(high) }]));
};

const toRecord = ({ partition, offset, key, value, headers }) => ({ partition, offset: Number(offset), key: key?.toString() ?? null, value: value?.toString() ?? null, headers });
// 그룹에 가입하지 않고 처음부터 지금의 끝까지 읽는다. 끝은 브로커가 알려 주므로 잠자는 시간에 기대지 않는다.
export const readAll = async (topic, { isolation = 'read_uncommitted', servers = brokers, limit = 30_000 } = {}) => {
  const partitions = Object.keys(await offsetsOf(topic, servers)).map(Number);
  const consumer = new confluent.KafkaConsumer({
    'bootstrap.servers': servers.join(','), 'group.id': `read-all-${topic}`, 'enable.auto.commit': false,
    'enable.partition.eof': true, 'isolation.level': isolation,
  }, { 'auto.offset.reset': 'earliest' });
  const [records, ended] = [[], new Set()];
  consumer.on('data', (message) => records.push(toRecord(message)));
  consumer.on('partition.eof', ({ partition }) => ended.add(partition));
  consumer.on('event.error', () => {});
  await new Promise((resolve, reject) => { consumer.connect({}, (error) => (error ? reject(error) : resolve())); });
  consumer.assign(partitions.map((partition) => ({ topic, partition, offset: 0 })));
  consumer.consume();
  try {
    await waitUntil(() => ended.size === partitions.length, `${topic}의 끝까지 읽음`, limit);
  } finally {
    await new Promise((resolve) => { consumer.disconnect(resolve); });
  }
  return records.sort((a, b) => a.partition - b.partition || a.offset - b.offset);
};

// 호스트에 브로커의 멈춤(pause), 재개(resume), 강제 종료(kill), 정상 종료(shutdown), 켜기(start), 망에서 떼기(cut), 붙이기(join)를 부탁한다.
export const host = async (action, index = 1) => {
  const answered = new Promise((resolve) => { process.stdin.once('data', (data) => { process.stdin.pause(); resolve(String(data).trim()); }); });
  process.stdin.resume();
  console.log(`@@host ${action} ${index}`);
  const answer = await answered;
  if (answer !== 'ok') throw new Error(`호스트의 ${action} 실패: ${answer}`);
};
