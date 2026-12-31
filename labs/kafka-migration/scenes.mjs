// 클라이언트를 바꾸고 새 토픽으로 옮기는 동안 빠짐, 두 번 처리, 순서 뒤집힘을 센다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { brokers, committedOf, confluent, createTopic, kafkaOf, offsetsOf, outcome, readAll, report, sleep, waitUntil } from '../kafka-common/client.mjs';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';

const range = (count, from = 0) => Array.from({ length: count }, (_, i) => from + i);
const producerOf = async () => {
  const producer = kafkaOf().producer({ kafkaJS: { idempotent: true } });
  await producer.connect();
  return producer;
};
const uniq = (list) => [...new Set(list)];

// kinds: 옛 클라이언트, 새 클라이언트의 기본(classic), 새 클라이언트의 새 리밸런스 방식
const consumerOf = (kind, groupId, seen, begin = true) => {
  if (kind === 'kafkajs') {
    const consumer = kafkaOf('kafkajs').consumer({ groupId, sessionTimeout: 10_000, heartbeatInterval: 500 });
    consumer.on(consumer.events.GROUP_JOIN, ({ payload }) => { seen.has = Object.values(payload.memberAssignment).flat().length; });
    consumer.on(consumer.events.CRASH, ({ payload }) => { seen.errors.push(payload.error.type ?? payload.error.name); });
    return [consumer, { fromBeginning: begin }];
  }
  const logger = { setLogLevel() {}, namespace() { return this; }, debug() {}, info() {}, warn() {}, error: (message) => seen.errors.push(String(message)) };
  const consumer = kafkaOf('confluent', { logger }).consumer({
    kafkaJS: { groupId, ...(begin !== 'default' && { fromBeginning: begin }), autoCommitInterval: 300 },
    ...(kind === 'next' && { 'group.protocol': 'consumer' }),
    rebalance_cb: () => { setTimeout(() => { if (!seen.stopped) seen.has = consumer.assignment().length; }, 100); },
  });
  return [consumer, {}];
};
const start = async (kind, groupId, topic, handle, begin) => {
  const seen = { has: 0, errors: [] };
  const [consumer, options] = consumerOf(kind, groupId, seen, begin);
  await consumer.connect();
  await consumer.subscribe({ topic, ...options });
  await consumer.run({ ...(kind === 'kafkajs' && { autoCommitInterval: 300 }), eachMessage: ({ message, partition }) => handle(message, partition) });
  return { seen, stop: () => { seen.stopped = true; return Promise.race([consumer.disconnect(), sleep(8000)]); } };
};
const lagOf = async (groupId, topic, ends) => {
  const committed = await committedOf(groupId, topic);
  return Object.entries(ends ?? await offsetsOf(topic)).reduce((sum, [p, { low, high }]) => sum + Math.max(0, high - (committed[p] ?? low)), 0);
};

const mixed = async (next) => {
  const topic = `mixed-${next}`;
  await createTopic(topic, { partitions: 6 });
  const producer = await producerOf();
  const got = [];
  const handle = (who) => async ({ value }) => { got.push([who, Number(value)]); };
  const old = await start('kafkajs', topic, topic, handle('old'));
  await waitUntil(() => old.seen.has === 6, '옛 컨슈머가 모두 맡음');
  const put = (from) => producer.send({ topic, messages: range(60, from).map((n) => ({ key: String(n), value: String(n) })) });
  await put(0);
  const added = await start(next, topic, topic, handle('new'));
  const shared = await waitUntil(() => old.seen.has + added.seen.has === 6 && added.seen.has > 0, '나눠 맡음', 15_000).then(() => true, () => false);
  await put(60);
  await waitUntil(() => new Set(got.map(([, n]) => n)).size === 120, '모두 받음', 15_000).catch(() => {});
  const missing = 120 - new Set(got.map(([, n]) => n)).size;
  const extraNow = () => got.length - new Set(got.map(([, n]) => n)).size;
  const extraDuring = extraNow();
  const during = [old.seen.has, added.seen.has];
  const receivedByNew = got.filter(([who]) => who === 'new').length;
  await old.stop();
  await put(120);
  const finished = await waitUntil(() => new Set(got.map(([, n]) => n)).size === 180, '넘겨받음', 20_000).then(() => true, () => false);
  await added.stop();
  await producer.disconnect();
  return { shared, missing, during, receivedByNew, finished, extraDuring, extra: extraNow(), errors: { old: uniq(old.seen.errors).slice(0, 3), new: uniq(added.seen.errors).slice(0, 3) } };
};

// 메시지 60건, 그 가운데 30건을 옛 그룹이 처리한 뒤 넘긴다. 처리 기록의 키는 (맡은 일, 이벤트 번호)다.
const handover = async (name, { group, begin, stopFirst, job }) => {
  const topic = `hand-${name}`;
  await createTopic(topic, { partitions: 6 });
  const producer = await producerOf();
  const [records, done] = [new Set(), []];
  const handle = (groupId) => async ({ value }) => {
    const key = `${job ?? groupId}:${value}`;
    if (records.has(key)) return;
    records.add(key);
    done.push(Number(value));
  };
  const put = (from) => producer.send({ topic, messages: range(30, from).map((n) => ({ key: String(n), value: String(n) })) });
  const old = await start('kafkajs', `${topic}-old`, topic, handle(`${topic}-old`));
  await put(0);
  await waitUntil(async () => done.length === 30 && await lagOf(`${topic}-old`, topic) === 0, '앞의 30건');
  if (stopFirst) await old.stop();
  if (stopFirst) await put(30);
  const nextGroup = group === 'same' ? `${topic}-old` : `${topic}-new`;
  const next = await start('confluent', nextGroup, topic, handle(nextGroup), begin);
  await waitUntil(() => next.seen.has === 6, '새 컨슈머가 맡음');
  if (!stopFirst) { await put(30); await sleep(3000); await old.stop(); }
  await put(60);
  await waitUntil(() => done.includes(89) && new Set(done).size === 90, '모두', 8000).catch(() => {});
  await next.stop();
  await producer.disconnect();
  return { missing: 90 - new Set(done).size, twice: done.length - new Set(done).size };
};

// 6개짜리 옛 토픽에서 12개짜리 새 토픽으로. 키 20개에 버전 1~7을 보내고, 화면이 옛 버전으로 돌아간 키를 센다.
const moveTopic = async (name, { late, wait, begin, split }) => {
  const [old, next, keys] = [`old-${name}`, `new-${name}`, range(20, 900001).map(String)];
  await createTopic(old, { partitions: 6 });
  await createTopic(next, { partitions: 12 });
  const [before, after] = [await producerOf(), await producerOf()];
  const put = (producer, topic, version) => producer.send({ topic, messages: keys.map((key) => ({ key, value: String(version) })) });
  for (const version of [1, 2, 3]) await put(before, old, version);
  // split이면 배포하는 동안 새 프로듀서가 앞의 상태를, 옛 프로듀서가 뒤의 상태를 쓴다.
  if (split) await put(after, next, 4);
  await put(before, old, split ? 5 : 4);
  if (!late) await before.disconnect();
  const ends = late ? undefined : await offsetsOf(old);
  if (!split) await put(after, next, 5);
  const [view, back, got] = [{}, new Set(), new Set()];
  const show = (slow) => async ({ key, value }) => {
    await sleep(slow);
    const [order, version] = [String(key), Number(value)];
    if (version < (view[order] ?? 0)) back.add(order);
    view[order] = version;
    got.add(`${order}:${version}`);
  };
  const first = await start('confluent', `${old}-g`, old, show(15));
  await waitUntil(() => first.seen.has === 6, '옛 토픽을 맡음');
  if (wait) await waitUntil(async () => await lagOf(`${old}-g`, old, ends) === 0, '옛 토픽을 다 읽음', 40_000);
  const second = await start('confluent', `${next}-g`, next, show(0), begin);
  await waitUntil(() => second.seen.has === 12, '새 토픽을 맡음');
  await sleep(500);
  if (late) { await put(before, old, 4.5); await before.disconnect(); }
  for (const version of [6, 7]) await put(after, next, version);
  await after.disconnect();
  const total = late ? 160 : 140;
  await waitUntil(() => got.size === total, '모두 받음', 8000).catch(() => {});
  await Promise.all([first.stop(), second.stop()]);
  return { back: back.size, missing: total - got.size };
};

const each = async (work, cases) => {
  const seen = {};
  for (const [name, options] of Object.entries(cases)) seen[name] = await work(name, options);
  return seen;
};
const scenes = {
  mixed: async () => ({ classic: await mixed('classic'), next: await mixed('next') }),
  handover: () => each(handover, {
    restart: { group: 'same', stopFirst: true, begin: true, job: 'stock' },
    latest: { group: 'new', stopFirst: true, begin: 'default', job: 'stock' },
    groupKey: { group: 'new', begin: true },
    jobKey: { group: 'new', begin: true, job: 'stock' },
  }),
  topic: () => each(moveTopic, {
    together: { late: false, wait: false, begin: true },
    lagOnly: { late: true, wait: true, begin: true },
    split: { late: false, wait: true, begin: true, split: true },
    latest: { late: false, wait: true, begin: 'default' },
    fixed: { late: false, wait: true, begin: true },
  }),
  // 원고의 두 코드. 같은 키 100개가 놓인 파티션을 kafkajs와 견준다.
  manuscript: async () => {
    const keys = range(100, 900001).map(String);
    const book = openChapter('kafka/16-migration');
    const native = new confluent.KafkaJS.Kafka({});
    const source = book.codeOf('네이티브 설정이면 파티셔너를 적습니다').replace('localhost:9092', brokers[0]);
    const { producer } = await evaluate(source, { kafka: native }, ['producer']);
    const { producer: plain } = await evaluate(source.replace(/.*'partitioner'.*\n/, ''), { kafka: native }, ['producer']);
    const producers = { old: kafkaOf('kafkajs').producer(), fixed: producer, plain };
    const places = {};
    for (const [topic, one] of Object.entries(producers)) {
      await createTopic(topic, { partitions: 12 });
      await one.connect();
      await one.send({ topic, messages: keys.map((key) => ({ key, value: '생성' })) });
      await one.disconnect();
      places[topic] = Object.fromEntries((await readAll(topic)).map(({ key, partition }) => [key, partition]));
    }
    const { consumer } = await book.evaluate('한 대씩 바꿀 때 넣는 새 컨슈머', { kafka: kafkaOf() }, ['consumer']);
    await consumer.connect();
    await consumer.subscribe({ topic: 'fixed' });
    await consumer.run({ eachMessage: async () => {} });
    const read = await waitUntil(() => consumer.assignment().length === 12, '새 컨슈머가 맡음');
    await consumer.disconnect();
    const sameAs = (name) => keys.filter((key) => places[name][key] === places.old[key]).length;
    return { same: sameAs('fixed'), plain: sameAs('plain'), read };
  },
  codecs: async () => {
    const seen = {};
    for (const codec of ['gzip', 'snappy', 'lz4', 'zstd']) {
      const topic = `codec-${codec}`;
      await createTopic(topic);
      const producer = kafkaOf().producer({ kafkaJS: { acks: -1 }, 'compression.codec': codec });
      await producer.connect();
      await producer.send({ topic, messages: [{ value: 'x'.repeat(2000) }] });
      await producer.disconnect();
      let got = 0;
      const reader = await start('kafkajs', topic, topic, async () => { got += 1; });
      await waitUntil(() => got || reader.seen.errors.length, '읽거나 오류', 15_000).catch(() => {});
      seen[codec] = got ? '읽음' : uniq(reader.seen.errors)[0];
      await outcome(reader.stop());
      seen[`${codec}-new`] = (await readAll(topic)).length;
    }
    return seen;
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
