// 키와 파티션의 관계, 파티션을 늘린 앞뒤의 순서를 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { confluent, createTopic, kafkaOf, kafkajs, offsetsOf, readAll, report, sleep, waitUntil, withAdmin } from '../kafka-common/client.mjs';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';

const KEYS = Array.from({ length: 100 }, (_, i) => `order-${900001 + i}`);
const SIZES = [6, 12];
const ORDER = 'order-900001';
const native = (config = {}) => new confluent.KafkaJS.Kafka({ 'bootstrap.servers': 'b1:9092' }).producer(config);

// 원고의 프로듀서를 그대로 만든다. import 줄과 주소만 실습에 맞춘다.
const manuscriptProducer = async (order) => {
  const source = openChapter('kafka/02-partition-keys').codeOf('주문 번호를 키로 보내는 프로듀서')
    .replace(/^import[^;]+;/, '').replaceAll('localhost:9092', 'b1:9092');
  return (await evaluate(source, { confluent, order }, ['producer'])).producer;
};
const makers = {
  block: async () => kafkaOf().producer({ kafkaJS: { acks: -1 } }),
  native: async () => native(),
  nativeSet: async () => native({ partitioner: 'murmur2_random' }),
  kafkajs: async () => kafkaOf('kafkajs').producer(),
  kafkajsLegacy: async () => kafkaOf('kafkajs').producer({ createPartitioner: kafkajs.Partitioners.LegacyPartitioner }),
};
const topicOf = (name, size) => `keys-${name}-${size}`;
const connected = async (maker) => { const producer = await maker(); await producer.connect(); return producer; };
const put = (producer, topic, values) => producer.send({ topic, messages: values.map(([key, value]) => ({ key, value })) });
const grow = (topic, count) => withAdmin((admin) => admin.createPartitions({ topicPartitions: [{ topic, count }] }), kafkaOf('kafkajs'))
  .then(() => waitUntil(async () => Object.keys(await offsetsOf(topic).catch(() => ({}))).length === count, `파티션 ${count}개`));
const partitionsOf = async (topic, value) => Object.fromEntries((await readAll(topic)).filter((r) => value === undefined || r.value === value).map((r) => [r.key, r.partition]));

// 화면 그룹의 컨슈머 둘. handle이 끝나야 다음 메시지로 간다.
const startGroup = async (groupId, topic, handle) => {
  const members = await Promise.all(['a', 'b'].map(async (name) => {
    const state = { name, partitions: [] };
    const consumer = kafkaOf().consumer({ kafkaJS: { groupId, fromBeginning: true } });
    await consumer.connect();
    await consumer.subscribe({ topic });
    await consumer.run({ eachMessage: async ({ partition, message }) => handle(name, partition, message) });
    return Object.assign(state, { consumer });
  }));
  return { members, stop: () => Promise.all(members.map(({ consumer }) => consumer.disconnect())) };
};

const scenes = {
  topics: async () => {
    for (const size of SIZES) for (const name of ['java', ...Object.keys(makers)]) await createTopic(topicOf(name, size), { partitions: size });
    return { keys: KEYS };
  },
  // 호스트가 Java 콘솔 프로듀서로 keys-java-*에 쓴 뒤에 부른다.
  partitioners: async () => {
    const seen = {};
    for (const [name, maker] of Object.entries(makers)) {
      const producer = await connected(maker);
      for (const size of SIZES) await put(producer, topicOf(name, size), KEYS.map((key) => [key, 'v']));
      await producer.disconnect();
    }
    for (const size of SIZES) for (const name of ['java', ...Object.keys(makers)]) seen[topicOf(name, size)] = await partitionsOf(topicOf(name, size));
    const same = (name, size) => KEYS.filter((key) => seen[topicOf(name, size)][key] === seen[topicOf('java', size)][key]).length;
    const java = (size) => seen[topicOf('java', size)];
    return {
      written: Object.fromEntries(Object.entries(seen).map(([topic, keys]) => [topic, Object.keys(keys).length])),
      same: Object.fromEntries(Object.keys(makers).map((name) => [name, SIZES.map((size) => same(name, size))])),
      moved: KEYS.filter((key) => java(6)[key] !== java(12)[key]).length,
      jumps: [...new Set(KEYS.map((key) => java(12)[key] - java(6)[key]))].sort((a, b) => a - b),
      example: KEYS.slice(0, 4).map((key) => [key, java(6)[key], java(12)[key]]),
    };
  },
  // 주문 하나의 생성과 결제를 보낸다. 앞 파티션을 읽는 컨슈머는 뒤의 메시지가 처리될 때까지 늦다.
  order: async () => {
    const seen = {};
    for (const [name, count] of [['same', 6], ['grown', 12]]) {
      const topic = `order-${name}`;
      await createTopic(topic, { partitions: 6 });
      const before = await connected(makers.block);
      await put(before, topic, [[ORDER, '주문 생성']]);
      if (count > 6) await grow(topic, count);
      const after = await connected(makers.block);
      await put(after, topic, [[ORDER, '결제 완료']]);
      await Promise.all([before.disconnect(), after.disconnect()]);
      const [done, screen] = [[], {}];
      const moved = count > 6;
      const group = await startGroup(topic, topic, async (member, partition, message) => {
        const value = message.value.toString();
        if (moved && value === '주문 생성') await waitUntil(() => done.some((d) => d.value === '결제 완료'), '결제 완료가 먼저 처리됨');
        screen[message.key.toString()] = value;
        done.push({ value, partition, member });
      });
      await waitUntil(() => done.length === 2, '둘 다 처리됨');
      await group.stop();
      seen[name] = { done, screen: screen[ORDER] };
    }
    return seen;
  },
  // 되돌아간 화면을 원본으로 맞춘다. 옛 파티션을 다 읽기 전에 맞추면 다시 덮인다.
  repair: async () => {
    const seen = {};
    for (const when of ['early', 'late']) {
      const topic = `repair-${when}`;
      await createTopic(topic, { partitions: 12 });
      const producer = await connected(makers.block);
      await producer.send({ topic, messages: [{ key: ORDER, value: '주문 생성', partition: 3 }, { key: ORDER, value: '결제 완료', partition: 9 }] });
      await producer.disconnect();
      const [done, screen, gate] = [[], {}, { open: false }];
      const group = await startGroup(topic, topic, async (member, partition, message) => {
        const value = message.value.toString();
        if (value === '주문 생성') await waitUntil(() => gate.open, '늦은 컨슈머가 이어 감');
        screen[ORDER] = value;
        done.push(value);
      });
      const repair = () => { screen[ORDER] = '결제 완료'; };
      await waitUntil(() => done.length === 1, '결제 완료 처리');
      if (when === 'early') repair();
      gate.open = true;
      await waitUntil(() => done.length === 2, '주문 생성 처리');
      if (when === 'late') repair();
      await group.stop();
      seen[when] = screen[ORDER];
    }
    return seen;
  },
  // 늘린 뒤에도 옛 프로듀서는 얼마 동안 옛 자리에 쓴다. 끝에서 시작하는 그룹은 새 파티션의 처음을 놓친다.
  stale: async () => {
    const topic = 'stale';
    const keys = KEYS.slice(0, 20);
    await createTopic(topic, { partitions: 6 });
    const old = await connected(async () => kafkaOf().producer({ kafkaJS: { acks: -1, metadataMaxAge: 8000 } }));
    const got = [];
    const consumer = kafkaOf().consumer({ kafkaJS: { groupId: topic, metadataMaxAge: 8000 } });
    await consumer.connect();
    await consumer.subscribe({ topic });
    await consumer.run({ eachMessage: async ({ message }) => { got.push(message.value.toString()); } });
    const all = (value) => keys.map((key) => [key, value]);
    await waitUntil(async () => { await put(old, topic, all('준비')); await sleep(300); return got.length; }, '읽기 시작');
    await put(old, topic, all('늘리기 전'));
    await grow(topic, 12);
    await put(old, topic, all('옛 프로듀서'));
    const fresh = await connected(makers.block);
    await put(fresh, topic, all('새 프로듀서'));
    const [before, stale, moved] = [await partitionsOf(topic, '늘리기 전'), await partitionsOf(topic, '옛 프로듀서'), await partitionsOf(topic, '새 프로듀서')];
    await waitUntil(async () => { await put(old, topic, all('탐색')); await sleep(400); return Object.values(await partitionsOf(topic, '탐색')).some((p) => p >= 6); }, '옛 프로듀서가 알아챔');
    await waitUntil(async () => { await put(fresh, topic, [[keys.find((key) => moved[key] >= 6), '확인']]); await sleep(400); return got.includes('확인'); }, '컨슈머가 새 파티션을 읽음');
    await sleep(1500);
    await Promise.all([consumer.disconnect(), old.disconnect(), fresh.disconnect()]);
    const count = (value) => got.filter((v) => v === value).length;
    return { stayed: keys.filter((key) => before[key] === stale[key]).length, moved: keys.filter((key) => before[key] !== moved[key]).length, gotFresh: count('새 프로듀서'), total: keys.length };
  },
  // 원고의 코드가 고른 자리는 Java와 같다.
  manuscript: async () => {
    await createTopic('order-events', { partitions: 6 });
    const producer = await manuscriptProducer({ id: ORDER, status: '주문 생성' });
    await producer.disconnect();
    return readAll('order-events');
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
