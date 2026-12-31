// 그룹의 시작점과 보존 삭제를 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { committedOf, confluent, createTopic, kafkaOf, offsetsOf, readAll, report, sleep, waitUntil, withAdmin } from '../kafka-common/client.mjs';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';

const DAY = 24 * 60 * 60 * 1000;
const CODE = '위치가 없으면 처음부터 읽는 컨슈머';
const send = async (topic, messages) => {
  const producer = kafkaOf().producer({ kafkaJS: { acks: -1 } });
  await producer.connect();
  for (const message of messages) await producer.send({ topic, messages: [typeof message === 'object' ? message : { value: String(message) }] });
  await producer.disconnect();
};

// 붙은 뒤(파티션을 받고 시작점까지 정한 뒤)에 돌려준다.
const member = async (consumer, got, isJoined, leave) => {
  await waitUntil(isJoined, '그룹에 붙음');
  await sleep(1500);
  return { got, leave: async () => { await sleep(1000); await leave(); return got; } };
};
const start = async (consumer, topic, subscribe, got) => {
  await consumer.connect();
  await consumer.subscribe({ topic, ...subscribe });
  await consumer.run({ eachMessage: async ({ message }) => { got.push(message.value.toString()); } });
};
const joiners = {
  confluent: async (topic, groupId, options) => {
    const [got, state] = [[], {}];
    const consumer = kafkaOf().consumer({ kafkaJS: { groupId, ...options }, rebalance_cb: ({ code }) => { state.joined ||= code === -175; } });
    await start(consumer, topic, {}, got);
    return member(consumer, got, () => state.joined, () => consumer.disconnect());
  },
  kafkajs: async (topic, groupId, options) => {
    const [got, state] = [[], {}];
    const consumer = kafkaOf('kafkajs').consumer({ groupId });
    consumer.on(consumer.events.GROUP_JOIN, () => { state.joined = true; });
    await start(consumer, topic, options, got);
    return member(consumer, got, () => state.joined, () => consumer.disconnect());
  },
};
const join = (topic, groupId, options = {}, client = 'confluent') => joiners[client](topic, groupId, options);
const EARLIEST = { fromBeginning: true };

// 원고의 컨슈머를 그대로 띄운다. import 줄과 주소만 실습에 맞춘다.
const joinManuscript = async () => {
  const got = [];
  const source = openChapter('kafka/01-log-offsets').codeOf(CODE).replace(/^import[^;]+;/, '').replaceAll('localhost:9092', 'b1:9092');
  const { consumer } = await evaluate(source, { confluent, handle: async (message) => { got.push(message.value.toString()); } }, ['consumer']);
  return member(consumer, got, () => consumer.assignment().length > 0, () => consumer.disconnect());
};

const setConfig = (topic, config) => withAdmin((admin) => admin.alterConfigs({
  resources: [{ type: 2, name: topic, configEntries: Object.entries(config).map(([name, value]) => ({ name, value: String(value) })) }],
}), kafkaOf('kafkajs'));
const lowReaches = (topic, low) => waitUntil(async () => (await offsetsOf(topic))[0].low >= low, `${topic}의 시작이 ${low}`);

const prepareKept = async () => {
  await createTopic('order-events');
  await send('order-events', [0, 1, 2]);
  await (await joinManuscript()).leave();
  await send('order-events', [3, 4]);
  return { at: (await committedOf('settlement', 'order-events'))[0], range: (await offsetsOf('order-events'))[0] };
};
// 읽지 않은 3번까지 보존 기간을 줄여 지운다.
const prepareTrimmed = async () => {
  const groups = ['trimmed-none', 'trimmed-earliest'];
  await createTopic('trimmed');
  await send('trimmed', [0, 1, 2]);
  await Promise.all(groups.map(async (group) => (await join('trimmed', group, EARLIEST)).leave()));
  await send('trimmed', [3]);
  await setConfig('trimmed', { 'retention.ms': 1000 });
  await lowReaches('trimmed', 4);
  await setConfig('trimmed', { 'retention.ms': 7 * DAY });
  await send('trimmed', [4]);
  return { at: await Promise.all(groups.map(async (group) => (await committedOf(group, 'trimmed'))[0])), range: (await offsetsOf('trimmed'))[0] };
};

const scenes = {
  prepare: async () => ({ kept: await prepareKept(), trimmed: await prepareTrimmed() }),
  // 호스트가 settlement의 위치를 settlement-v2에 옮겨 적은 뒤에 부른다.
  attach: async () => {
    const members = {
      reading: await joinManuscript(),
      fresh: await join('order-events', 'fresh'),
      freshEarliest: await join('order-events', 'fresh-earliest', EARLIEST),
      kafkajs: await join('order-events', 'kafkajs', {}, 'kafkajs'),
      kafkajsEarliest: await join('order-events', 'kafkajs-earliest', EARLIEST, 'kafkajs'),
      renamed: await join('order-events', 'settlement-new'),
      moved: await join('order-events', 'settlement-v2'),
      trimmed: await join('trimmed', 'trimmed-none'),
      trimmedEarliest: await join('trimmed', 'trimmed-earliest', EARLIEST),
    };
    await Promise.all(['order-events', 'trimmed'].map((topic) => send(topic, [5])));
    const got = {};
    for (const [name, { leave }] of Object.entries(members)) got[name] = await leave();
    return { got, left: (await readAll('order-events')).length };
  },
  // 이름을 바꾼 새 코드가 옛 코드와 함께 돈다.
  together: async () => {
    await createTopic('together');
    const [old, fresh] = [await join('together', 'v1'), await join('together', 'v2')];
    await send('together', [0, 1]);
    return { old: await old.leave(), fresh: await fresh.leave() };
  },
  // 붙은 뒤의 것만 읽은 그룹의 설정을 바꿔 다시 띄운다. 그 뒤 호스트가 위치를 되돌린다.
  late: async () => {
    await createTopic('late');
    await send('late', [0, 1]);
    const first = await join('late', 'late');
    await send('late', [2]);
    const got = { first: await first.leave() };
    return { ...got, changed: await (await join('late', 'late', EARLIEST)).leave() };
  },
  rewound: async () => (await join('late', 'late', EARLIEST)).leave(),
  // 적어 둔 위치가 없으면 오류를 내게 한 컨슈머
  strict: async () => {
    await createTopic('strict');
    await send('strict', [0]);
    const errors = [];
    const logger = { setLogLevel() {}, namespace() { return this; }, debug() {}, info() {}, warn() {}, error: (message) => errors.push(String(message)) };
    const got = [];
    const consumer = new confluent.KafkaJS.Kafka({ kafkaJS: { brokers: ['b1:9092'], logger } }).consumer({ kafkaJS: { groupId: 'strict' }, 'auto.offset.reset': 'error' });
    await start(consumer, 'strict', {}, got);
    await waitUntil(() => errors.length, '오류');
    await send('strict', [1]);
    await sleep(2000);
    await consumer.disconnect();
    return { got, errors };
  },
  // 타임스탬프를 직접 적어 열흘 동안 드문드문 들어온 토픽을 만든다.
  retention: async () => {
    const at = (days) => ({ value: days ? `${days}일 전` : '오늘', timestamp: String(Date.now() - days * DAY) });
    const plans = {
      sparse: { days: [10, 5, 0] },
      stopped: { days: [10, 9] },
      daily: { config: { 'segment.ms': DAY }, days: [10, 5, 0] },
    };
    for (const [topic, { config, days }] of Object.entries(plans)) {
      await createTopic(topic, { config });
      await send(topic, days.map(at));
    }
    await lowReaches('stopped', 2);
    await lowReaches('daily', 1);
    await sleep(4000);
    const left = {};
    for (const [topic, { days }] of Object.entries(plans)) left[topic] = { put: days.map((day) => at(day).value), left: (await readAll(topic)).map(({ value }) => value) };
    const ahead = await send('sparse', [{ value: '두 시간 뒤', timestamp: String(Date.now() + DAY / 12) }]).then(() => 'ok', (error) => error.type);
    return { left, ahead };
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
