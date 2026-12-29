// 팔로워 둘을 떼어 ISR을 리더 하나로 줄이고, 쓴 뒤에 리더를 끝낸다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { brokers, createTopic, host, kafkaOf, outcome, readAll, report, sleep, waitUntil, withAdmin } from '../kafka-common/client.mjs';

const LEADER = 1;
const FOLLOWERS = [2, 3];
const CASES = {
  unclean: { min: 1, unclean: true, acks: -1 },
  clean: { min: 1, unclean: false, acks: -1 },
  strict: { min: 2, unclean: false, acks: -1 },
  strictUnclean: { min: 2, unclean: true, acks: -1 },
  weak: { min: 2, unclean: false, acks: 1 },
  // ISR이 하나로 준 뒤에 하한을 2로 올린다.
  raised: { min: 1, unclean: false, acks: -1 },
};
const names = Object.keys(CASES);
const all = async (work) => Object.fromEntries(await Promise.all(names.map(async (name) => [name, await work(name, CASES[name])])));
const serversOf = (numbers) => numbers.map((n) => brokers[n - 1]);

// 리더를 1번으로 고정하려고 레플리카의 자리를 적어 만든다.
const createPinned = (topics) => withAdmin((admin) => admin.createTopics({
  topics: topics.map(({ topic, config }) => ({ topic, replicaAssignment: [{ partition: 0, replicas: [LEADER, ...FOLLOWERS] }], configEntries: Object.entries(config).map(([name, value]) => ({ name, value: String(value) })) })),
}), kafkaOf('kafkajs'));

const stateOf = async (alive) => {
  const found = await outcome(withAdmin((admin) => admin.fetchTopicMetadata({ topics: names, timeout: 3000 }), kafkaOf('confluent', { brokers: serversOf(alive) })));
  if (!found.ok) return {};
  return Object.fromEntries(found.value.map(({ name, partitions: [p] }) => [name, { leader: p.leader, isr: [...p.isr].sort() }]));
};
const waitState = (alive, check, what) => waitUntil(async () => {
  const state = await stateOf(alive);
  return names.every((name) => state[name] && check(state[name])) && state;
}, what, 40_000);

const producerOf = async ({ acks }, limit = 5000) => {
  const producer = kafkaOf().producer({ kafkaJS: { acks }, 'message.timeout.ms': limit });
  await producer.connect();
  return producer;
};
// 장애를 겪지 않은 프로듀서로 쓴다. 끊긴 연결을 되살리는 시간이 결과에 섞이지 않게 한다.
const writeAfresh = async (topic, options, value) => {
  const producer = await producerOf(options, 8000);
  const ok = await write(producer, topic, value);
  await producer.disconnect().catch(() => {});
  return ok;
};
const write = async (producer, topic, value) => (await outcome(producer.send({ topic, messages: [{ key: '900001', value }] }))).ok;
const valuesOf = async (topic, alive) => (await readAll(topic, { servers: serversOf(alive) })).map(({ value }) => value);
// 실패의 까닭은 다시 시도하지 않는 kafkajs로 본다. 기준 클라이언트는 다시 시도하다 시간 초과로 끝난다.
const refusal = async (topic, alive) => {
  const producer = kafkaOf('kafkajs', { brokers: serversOf(alive), retry: { retries: 0 } }).producer();
  await producer.connect();
  const type = await producer.send({ topic, acks: -1, messages: [{ value: 'x' }] }).then(() => '성공', (error) => (error.cause ?? error).type);
  await producer.disconnect();
  return type;
};
const raiseMinimum = (topic, alive) => withAdmin((admin) => admin.alterConfigs({
  validateOnly: false, resources: [{ type: 2, name: topic, configEntries: [{ name: 'min.insync.replicas', value: '2' }] }],
}), kafkaOf('kafkajs', { brokers: serversOf(alive) }));

const scenes = {
  outage: async () => {
    await createPinned(names.map((topic) => ({ topic, config: { 'min.insync.replicas': CASES[topic].min, 'unclean.leader.election.enable': CASES[topic].unclean } })));
    await waitState([1, 2, 3], ({ leader, isr }) => leader === LEADER && isr.length === 3, '셋 모두 ISR');
    const producers = await all((_, options) => producerOf(options));
    const send = (value) => all((topic) => write(producers[topic], topic, value));
    const seen = { a: await send('a') };
    for (const n of FOLLOWERS) await host('cut', n);
    await waitState([LEADER], ({ isr }) => isr.length === 1, 'ISR이 리더 하나');
    seen.c = await send('c');
    seen.refusal = await refusal('strict', [LEADER]);
    await raiseMinimum('raised', [LEADER]);
    seen.raised = await write(producers.raised, 'raised', 'e');
    seen.readable = await all((topic) => valuesOf(topic, [LEADER]));
    await host('kill', LEADER);
    for (const n of FOLLOWERS) await host('join', n);
    await waitState(FOLLOWERS, ({ leader }) => leader !== LEADER, '컨트롤러가 리더의 죽음을 앎');
    await sleep(4000);
    seen.after = await stateOf(FOLLOWERS);
    seen.d = await all((topic, options) => writeAfresh(topic, options, 'd'));
    await host('start', LEADER);
    await waitState([1, 2, 3], ({ isr }) => isr.length === 3, '다시 셋');
    seen.final = await all((topic) => valuesOf(topic, [1, 2, 3]));
    return seen;
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
