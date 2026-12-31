// 브로커 셋을 한 대씩 재시작하며 조합마다의 발행과 그룹을 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { brokers, confluent, createTopic, host, kafkaOf, outcome, readAll, report, sleep, waitUntil, withAdmin } from '../kafka-common/client.mjs';
import { openBridge } from '../kafka-common/bridge.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const ALL = [1, 2, 3];
// [레플리카가 놓인 브로커, 하한]
const TOPICS = { r3m2: [ALL, 2], r3m1: [ALL, 1], r2m2: [[1, 2], 2], r3m3: [ALL, 3] };
const names = Object.keys(TOPICS);
const others = (down) => ALL.filter((n) => n !== down);
const serversOf = (numbers) => numbers.map((n) => brokers[n - 1]);
const createAll = () => withAdmin((admin) => admin.createTopics({
  topics: names.map((topic) => ({ topic, replicaAssignment: [{ partition: 0, replicas: TOPICS[topic][0] }], configEntries: [{ name: 'min.insync.replicas', value: String(TOPICS[topic][1]) }] })),
}), kafkaOf('kafkajs'));

const stateOf = async (alive, topics) => {
  const found = await outcome(withAdmin((admin) => admin.fetchTopicMetadata({ topics, timeout: 3000 }), kafkaOf('confluent', { brokers: serversOf(alive) })));
  return found.ok ? Object.fromEntries(found.value.map(({ name, partitions: [p] }) => [name, { leader: p.leader, isr: p.isr.length }])) : {};
};
const waitState = (alive, topics, check, what) => waitUntil(async () => {
  const state = await stateOf(alive, topics);
  return topics.every((name) => state[name] && check(state[name], name)) && state;
}, what, 40_000);
const full = (topics) => waitState(ALL, topics, ({ isr }, name) => isr === TOPICS[name][0].length, 'ISR이 모두 돌아옴');

const producerOf = async (options = {}, limit = 6000) => {
  const producer = kafkaOf().producer({ kafkaJS: { idempotent: true, ...options }, 'message.timeout.ms': limit });
  await producer.connect();
  return producer;
};
const all = async (work) => Object.fromEntries(await Promise.all(names.map(async (name) => [name, await work(name)])));

const createSpread = async (topics, replicas = ALL) => {
  await withAdmin((admin) => admin.createTopics({ topics: topics.map((topic) => ({ topic, replicaAssignment: [{ partition: 0, replicas }], configEntries: [{ name: 'min.insync.replicas', value: '2' }] })) }), kafkaOf('kafkajs'));
  await waitState(ALL, topics, ({ isr }) => isr === ALL.length, 'ISR이 모두 돌아옴');
};

const INTERNAL = '__consumer_offsets';
const coordinatorOf = async (alive) => (await stateOf(alive, [INTERNAL]))[INTERNAL]?.leader;
// 그룹이 하나라도 있어야 내부 토픽이 생긴다.
const findCoordinator = async () => {
  await createTopic('warm');
  const consumer = kafkaOf().consumer({ kafkaJS: { groupId: 'warm' } });
  await consumer.connect();
  await consumer.subscribe({ topic: 'warm' });
  await consumer.run({ eachMessage: async () => {} });
  const found = await waitUntil(async () => { const now = await coordinatorOf(ALL); return now > 0 && now; }, '코디네이터', 40_000);
  await consumer.disconnect();
  return found;
};
const makeConsumer = (client, groupId, autoCommit, seen, servers) => {
  if (client === 'confluent') return kafkaOf().consumer({ kafkaJS: { groupId, fromBeginning: true, autoCommit }, rebalance_cb: ({ code }) => { seen.joins += code === -175 ? 1 : 0; } });
  const consumer = kafkaOf('kafkajs', { brokers: servers }).consumer({ groupId });
  consumer.on(consumer.events.GROUP_JOIN, () => { seen.joins += 1; });
  return consumer;
};
// each면 메시지마다 직접 커밋하고, 아니면 자동 커밋에 맡긴다.
const startReader = async (client, each, topic, name = `${client}-${each ? 'each' : 'auto'}`, servers = brokers) => {
  const seen = { name, got: [], joins: 0, errors: [] };
  const consumer = makeConsumer(client, seen.name, !each, seen, servers);
  const commit = async (partition, offset) => {
    const result = await outcome(consumer.commitOffsets([{ topic, partition, offset: String(Number(offset) + 1) }]));
    if (result.ok) return;
    seen.errors.push(result.message);
    throw new Error(result.message);
  };
  await consumer.connect();
  await consumer.subscribe({ topic, ...(client === 'kafkajs' && { fromBeginning: true }) });
  await consumer.run({ ...(client === 'kafkajs' && { autoCommit: !each }), eachMessage: async ({ partition, message }) => {
    seen.got.push(Number(message.offset));
    await sleep(10);
    if (each) await commit(partition, message.offset);
  } });
  return seen;
};

const scenes = {
  // 한 대를 내리고, 조합마다 한 건을 보내 보고, ISR이 돌아온 뒤 다음 브로커로 간다.
  rolling: async () => {
    await createAll();
    await full(names);
    const producers = await all(() => producerOf());
    const seen = Object.fromEntries(names.map((name) => [name, []]));
    for (const down of ALL) {
      await host('shutdown', down);
      await waitState(others(down), names, ({ leader }) => leader !== down, '새 리더');
      const sent = await all(async (topic) => (await outcome(producers[topic].send({ topic, messages: [{ value: `${down}번이 내려감` }] }))).ok);
      names.forEach((name) => seen[name].push(sent[name]));
      await host('start', down);
      await full(names);
    }
    const lost = await all(async (topic) => {
      const kept = (await readAll(topic)).map(({ value }) => value);
      return ALL.filter((down, i) => seen[topic][i] && !kept.includes(`${down}번이 내려감`)).length;
    });
    return { seen, lost };
  },
  // 브로커가 적었다는 답을 버리고 그 리더를 끝낸다. 재시도는 새 리더로 간다.
  retry: async () => {
    const topics = { off: false, on: true };
    const list = Object.keys(topics);
    await createSpread(list);
    const bridges = await Promise.all(ALL.map((index) => openBridge({ index })));
    const viaBridges = { kafkaJS: { brokers: bridges.map(({ address }) => address) } };
    const senders = await Promise.all(list.map(async (topic) => {
      const producer = new confluent.KafkaJS.Kafka(viaBridges).producer({ kafkaJS: { idempotent: topics[topic], acks: -1, logLevel: confluent.KafkaJS.logLevel.NOTHING }, 'message.timeout.ms': 60_000 });
      await producer.connect();
      await producer.send({ topic, messages: [{ value: '준비' }] });
      return () => outcome(producer.send({ topic, messages: [{ value: '결제완료' }] }));
    }));
    const rule = bridges[0].dropResponse('Produce', { times: 100 });
    const sent = senders.map((send) => send());
    await waitUntil(() => rule.hit >= list.length, '답을 버림');
    await host('kill', 1);
    const ok = (await Promise.all(sent)).map((result) => result.ok);
    const kept = await Promise.all(list.map((topic) => readAll(topic, { servers: serversOf([2, 3]) })));
    return Object.fromEntries(list.map((topic, i) => [topic, { ok: ok[i], kept: kept[i].filter(({ value }) => value === '결제완료').length }]));
  },
  // 그룹 코디네이터인 브로커를 내린다(shutdown, kill). 메시지가 있는 파티션의 리더는 살아 있다.
  coordinator: async (action) => {
    const topic = 'events';
    const old = await findCoordinator();
    await createSpread([topic], [...others(old), old]);
    const groups = await Promise.all([['confluent', true], ['confluent', false], ['kafkajs', true], ['kafkajs', false]].map(([client, each]) => startReader(client, each, topic)));
    const producer = await producerOf({}, 60_000);
    let [sending, count] = [true, 0];
    const work = (async () => { for (; sending; count += 1) { await producer.send({ topic, messages: [{ value: String(count) }] }); await sleep(40); } })();
    const everyone = (check, limit) => waitUntil(() => groups.every(check), '모든 그룹', limit).then(() => true, () => false);
    await everyone(({ got }) => got.length > 40, 40_000);
    await host(action, old);
    await waitUntil(async () => { const now = await coordinatorOf(others(old)); return now > 0 && now !== old; }, '새 코디네이터', 40_000);
    const from = count;
    const reached = ({ got }) => Math.max(...got) >= from + 50;
    await sleep(4000);
    await everyone(reached, 16_000);
    const during = groups.map(reached);
    await host('start', old);
    const after = await everyone(reached, 40_000);
    sending = false;
    await work;
    await everyone(({ got }) => new Set(got).size === count, 30_000);
    return { after, groups: Object.fromEntries(groups.map(({ name, got, joins, errors }, i) => [name, { during: during[i], missing: count - new Set(got).size, again: got.length - new Set(got).size, joins, errors: [...new Set(errors)].slice(0, 3) }])) };
  },
  // 코디네이터가 없는 동안, 멈춘 kafkajs 프로세스를 끝내고 같은 그룹과 같은 접속 주소로 다시 띄운다.
  restart: async () => {
    const topic = 'events';
    const old = await findCoordinator();
    await createSpread([topic], [...others(old), old]);
    const producer = await producerOf({}, 60_000);
    const put = (count) => producer.send({ topic, messages: Array.from({ length: count }, (_, i) => ({ value: String(i) })) });
    const open = () => startWorker(new URL('./reader.mjs', import.meta.url), [topic], { limit: 90_000 });
    const first = open();
    await put(50);
    await first.until('committed', (offset) => offset === 50);
    await host('kill', old);
    await waitUntil(async () => { const now = await coordinatorOf(others(old)); return now > 0 && now !== old; }, '새 코디네이터', 40_000);
    await put(50);
    await sleep(20_000);
    const stopped = !first.told('committed').some((offset) => offset > 50);
    await first.kill();
    const next = open();
    await next.until('committed', (offset) => offset === 100);
    const seen = { stopped, from: next.told('got')[0], errors: next.told('failed').length };
    await next.kill();
    return seen;
  },
  // 1번이 내려간 동안 새로 뜨는 클라이언트
  bootstrap: async () => {
    await createTopic('hello');
    await host('shutdown', 1);
    await sleep(1000);
    const ask = async (servers) => (await outcome(Promise.race([withAdmin((admin) => admin.listTopics({ timeout: 4000 }), kafkaOf('confluent', { brokers: servers })), sleep(8000).then(() => { throw new Error('붙지 못함'); })]))).ok;
    return { one: await ask(serversOf([1])), three: await ask(brokers) };
  },
};

report(await scenes[process.argv[2]](process.argv[3]));
process.exit(0);
