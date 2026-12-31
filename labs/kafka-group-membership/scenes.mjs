// 처리가 제한 시간을 넘긴 컨슈머가 그룹에서 빠지는 것을 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { committedOf, createTopic, kafkaOf, report, sleep } from '../kafka-common/client.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const start = (options) => startWorker(new URL('./consumer.mjs', import.meta.url), [JSON.stringify(options)]);
const fill = async (topic, count) => {
  await createTopic(topic);
  const producer = kafkaOf().producer({ kafkaJS: { acks: -1 } });
  await producer.connect();
  await producer.send({ topic, messages: Array.from({ length: count }, (_, i) => ({ value: String(i) })) });
  await producer.disconnect();
};
const summary = (worker) => Object.fromEntries(['saved', 'committed', 'refused', 'answer'].map((type) => [type, worker.told(type)]));
const alone = async (name, options, { count = 12, watch = 12_000 } = {}) => {
  await fill(name, count);
  const worker = start({ topic: name, ...options });
  await worker.until('running');
  await sleep(watch);
  await worker.kill();
  return { ...summary(worker), left: (await committedOf(name, name))[0] ?? null };
};
// 앞 컨슈머가 1번을 오래 붙잡은 사이 둘째 컨슈머가 들어온다.
const handover = async (name, options, after = 2500) => {
  await fill(name, 3);
  const first = start({ topic: name, slowAt: 1, ...options });
  await first.until('got', (n) => n === 1);
  const from = Date.now();
  const next = start({ topic: name, ...options, slowAt: undefined });
  await next.until('saved', (n) => n === 1);
  const took = Date.now() - from;
  if (options.slow < 60_000) await first.until('saved', (n) => n === 1);
  await sleep(after);
  const seen = { took, first: summary(first), next: summary(next), left: (await committedOf(name, name))[0] ?? null };
  await Promise.all([first.kill(), next.kill()]);
  return seen;
};
const together = async (cases) => Object.fromEntries(await Promise.all(Object.entries(cases).map(async ([name, work]) => [name, await work(name)])));

const scenes = {
  // 표의 다섯 줄. 메시지 12건을 건당 0.3초로 처리한다.
  loop: () => together({
    eight: (n) => alone(n, { mode: 'auto', limit: 1000, batch: 8, each: 300 }),
    marked: (n) => alone(n, { mode: 'manuscript', limit: 1000, batch: 8, each: 300 }),
    two: (n) => alone(n, { mode: 'auto', limit: 1000, batch: 2, each: 300 }),
    kafkajs: (n) => alone(n, { client: 'kafkajs', mode: 'auto', limit: 1500, each: 300 }),
    heartbeat: (n) => alone(n, { client: 'kafkajs', mode: 'heartbeat', limit: 1500, each: 300 }),
  }),
  // 계산만 하느라 이벤트 루프를 놓지 않는 컨슈머. 5초 동안 1번을 붙잡는다.
  blocked: () => together(Object.fromEntries(['confluent', 'kafkajs'].map((client) => [`blocked-${client}`, async (name) => {
    await fill(name, 3);
    const options = { topic: name, client, limit: client === 'kafkajs' ? 1500 : 30_000 };
    const first = start({ ...options, slowAt: 1, slow: 5000, blocks: true });
    await first.until('got', (n) => n === 1);
    const next = start(options);
    await sleep(4000);
    const during = next.told('saved');
    await first.until('saved', (n) => n === 1);
    await sleep(3000);
    const seen = { during, first: summary(first), next: summary(next), left: (await committedOf(name, name))[0] ?? null };
    await Promise.all([first.kill(), next.kill()]);
    return seen;
  }]))),
  evicted: () => together({
    confluent: (n) => handover(`evict-${n}`, { client: 'confluent', limit: 1500, slow: 8000 }),
    kafkajs: (n) => handover(`evict-${n}`, { client: 'kafkajs', limit: 1500, slow: 8000 }),
  }),
  stuck: () => together({
    short: (n) => handover(n, { limit: 1500, slow: 1e8 }, 100),
    long: (n) => handover(n, { limit: 6000, slow: 1e8 }, 100),
  }),
};

report(await scenes[process.argv[2]]());
process.exit(0);
