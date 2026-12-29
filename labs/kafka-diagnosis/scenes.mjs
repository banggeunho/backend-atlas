// 같은 신고를 낳는 고장 다섯을 하나씩 일으키고 같은 값을 두 번 잰다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { brokers, committedOf, createTopic, host, kafkaOf, offsetsOf, report, sleep, waitUntil, withAdmin } from '../kafka-common/client.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const PARTITIONS = [0, 1, 2];
const start = (topic, fault) => startWorker(new URL('./consumer.mjs', import.meta.url), [topic, fault], { limit: 60_000 });
const producer = kafkaOf().producer({ kafkaJS: { acks: -1 } });
await producer.connect();
const put = (topic, value) => producer.send({ topic, messages: PARTITIONS.map((partition) => ({ partition, value: String(partition === 1 && value === 5 ? 'bad' : value) })) });

const lookAt = async (topic) => {
  const [ends, committed] = [await offsetsOf(topic), await committedOf(topic, topic)];
  return PARTITIONS.map((p) => ({ end: ends[p].high, committed: committed[p] ?? null }));
};
const observe = async (fault) => {
  const topic = `stock-${fault}`;
  await createTopic(topic, { partitions: PARTITIONS.length });
  let sending = true;
  const sends = (async () => {
    for (let n = 0; sending; n += 1) {
      if (n < 4 || fault !== 'none') await put(topic, n);
      await sleep(100);
    }
  })();
  const workers = [start(topic, fault)];
  const done = () => workers.flatMap((worker) => worker.told('done'));
  if (fault === 'uncommitted') {
    await waitUntil(() => done().length > 9, '처리만 하고 커밋하지 않음');
    await workers[0].kill();
    workers.push(start(topic, 'none'));
  }
  await sleep(14_000);
  const before = await lookAt(topic);
  await sleep(4000);
  const after = await lookAt(topic);
  sending = false;
  await sends;
  await Promise.all(workers.map((worker) => worker.kill()));
  return { before, after, done: done().length, twice: done().length - new Set(done()).size };
};

const scenes = {
  five: async () => {
    const names = ['none', 'kicked', 'poison', 'uncommitted', 'blocked'];
    const seen = {};
    for (const pair of [names.slice(0, 3), names.slice(3)]) await Promise.all(pair.map(async (name) => { seen[name] = await observe(name); }));
    return seen;
  },
  // 팔로워를 끝내 ISR을 하한보다 줄이고 acks=1로 쓴다. 리더의 로그에는 있지만 확정되지 않는다.
  behind: async () => {
    const topic = 'behind';
    await withAdmin((admin) => admin.createTopics({ topics: [{ topic, replicaAssignment: [{ partition: 0, replicas: [1, 2] }], configEntries: [{ name: 'min.insync.replicas', value: '2' }] }] }), kafkaOf('kafkajs'));
    const quick = kafkaOf('confluent', { brokers: brokers.slice(0, 1) }).producer({ kafkaJS: { acks: 1 } });
    await quick.connect();
    const one = async () => (await quick.send({ topic, messages: [{ value: '주문' }] }))[0];
    await one();
    await sleep(1000);
    await host('kill', 2);
    await sleep(8000);
    const answered = [];
    for (let i = 0; i < 3; i += 1) answered.push(Number((await one()).baseOffset));
    return { answered };
  },
  // 운영 그룹의 컨슈머 하나를 띄우고, 호스트가 같은 이름의 콘솔 컨슈머를 붙이는 동안 받은 것을 적는다.
  guest: async (protocol) => {
    const topic = `guest-${protocol}`;
    await createTopic(topic, { partitions: 6 });
    let has = 0;
    const got = [];
    const consumer = kafkaOf().consumer({ kafkaJS: { groupId: topic, fromBeginning: true }, 'group.protocol': protocol, rebalance_cb: () => { setTimeout(() => { has = consumer.assignment().length; }, 200); } });
    await consumer.connect();
    await consumer.subscribe({ topic });
    await consumer.run({ eachMessage: async ({ message }) => { got.push(Number(message.value)); } });
    await waitUntil(() => has === 6, '모두 맡음');
    let least = 6;
    let sent = 0;
    for (const until = Date.now() + 25_000; Date.now() < until; await sleep(100)) {
      await producer.send({ topic, messages: [{ partition: sent % 6, value: String(sent) }] });
      sent += 1;
      least = Math.min(least, has);
    }
    await sleep(1500);
    return { least, sent, missing: sent - new Set(got).size };
  },
};

report(await scenes[process.argv[2]](process.argv[3]));
process.exit(0);
