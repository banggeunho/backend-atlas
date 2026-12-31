// 컨슈머 셋 가운데 하나를 바꾸며 남은 둘이 내려놓는 파티션을 센다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { createTopic, kafkaOf, report, sleep, waitUntil, committedOf } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const range = (n) => Array.from({ length: n }, (_, i) => i);
const EAGER = { 'partition.assignment.strategy': 'range' };
const COOPERATIVE = { 'partition.assignment.strategy': 'cooperative-sticky' };
const NEXT = { 'group.protocol': 'consumer' };
const MODES = {
  eager: () => ({ raw: EAGER }),
  cooperative: () => ({ raw: COOPERATIVE }),
  next: () => ({ raw: NEXT }),
  fixed: (id) => ({ raw: { ...EAGER, 'group.instance.id': `s${id}` } }),
  kafkajs: () => ({ client: 'kafkajs' }),
};
const start = (options) => startWorker(new URL('./consumer.mjs', import.meta.url), [JSON.stringify(options)], { limit: 60_000 });
const fill = async (topic, count, partitions = 6) => {
  await createTopic(topic, { partitions });
  const producer = kafkaOf().producer({ kafkaJS: { acks: -1 } });
  await producer.connect();
  await producer.send({ topic, messages: range(count).map((n) => ({ value: String(n), partition: n % partitions })) });
  await producer.disconnect();
};
const moves = (workers) => workers.flatMap((w) => [...w.told('took'), ...w.told('gave')]).length;
// 파티션이 오가는 것이 멎을 때까지 기다린다.
const quiet = async (workers, gap) => { let before = -1; while (moves(workers) !== before) { before = moves(workers); await sleep(gap); } };
const heldBy = (w) => w.told('has').at(-1) ?? 0;
// 새 방식은 5초마다 소식을 받아 중간에도 한동안 조용하다. 여섯 개가 고르게 나뉜 것까지 확인한다.
const settled = async (workers) => {
  await waitUntil(() => workers.every((w) => heldBy(w) === 6 / workers.length), '고르게 나뉨', 40_000);
  await quiet(workers, 2500);
};
const given = (workers) => workers.flatMap((w) => w.told('gave')).flat().length;
const doneOf = (workers) => workers.flatMap((w) => w.told('done'));
const repeated = (workers) => { const all = doneOf(workers); return all.length - new Set(all).size; };

// 1번을 끝낸 뒤 멎기를 기다렸다가 새 것을 띄운다. 남은 둘이 내려놓은 파티션을 두 때로 나눠 센다.
const replace = async (mode, signal = 'SIGTERM') => {
  const topic = `replace-${mode}-${signal}`;
  await fill(topic, 1200);
  const options = (id) => ({ topic, ...MODES[mode](id) });
  const [leaving, ...staying] = range(3).map((i) => start(options(i)));
  await Promise.all([leaving, ...staying].map((w) => w.until('running')));
  await settled([leaving, ...staying]);
  const from = given(staying);
  await leaving.kill(signal);
  await (mode === 'fixed' ? sleep(1000) : settled(staying));
  const left = given(staying) - from;
  const comes = start(options(0));
  await comes.until('running');
  await settled([...staying, comes]);
  const joined = given(staying) - from - left;
  const seen = { left, joined, repeated: repeated([leaving, ...staying, comes]) };
  await Promise.all([...staying, comes].map((w) => w.kill()));
  return seen;
};
const several = async (modes) => Object.fromEntries(await Promise.all(modes.map(async (mode) => [mode, await replace(mode)])));

// 알리고 나갈 때와 그냥 죽을 때, 다른 컨슈머가 이어받기까지와 다시 받은 수
const ending = async (signal) => {
  const topic = `ending-${signal}`;
  await fill(topic, 1000, 2);
  const [first, second] = [start({ topic, raw: EAGER }), start({ topic, raw: EAGER })];
  await Promise.all([first, second].map((w) => w.until('running')));
  await quiet([first, second], 2500);
  const [mine] = first.told('took').at(-1);
  const before = second.told('took').length;
  const from = Date.now();
  await first.kill(signal);
  await waitUntil(() => second.told('took').slice(before).some((partitions) => partitions.includes(mine)), '이어받음');
  const took = Date.now() - from;
  await waitUntil(() => new Set(doneOf([first, second])).size === 1000, '모두 처리함');
  const seen = { took, repeated: repeated([first, second]), all: new Set(doneOf([first, second])).size };
  await second.kill();
  return seen;
};
// 두 컨슈머가 같은 때에 처리하고 있던 메시지의 수
const overlaps = (one, other) => one.told('span').filter((a) => other.told('span').some((b) => a.from < b.to && b.from < a.to)).length;
const sameId = async (name, protocol) => {
  const topic = `same-${name}`;
  await fill(topic, 60, 2);
  const options = { topic, slow: 300, raw: { ...protocol, 'group.instance.id': 'same' } };
  const old = start(options);
  await old.until('done');
  const next = start(options);
  await sleep(9000);
  const [a, b] = [old.told('done'), next.told('done')];
  const seen = { old: a.length, next: b.length, both: a.filter((n) => b.includes(n)).length, together: overlaps(old, next), errors: [old, next].map((w) => w.told('error').slice(0, 2)) };
  await Promise.all([old.kill(), next.kill()]);
  return seen;
};
// 즉시 방식의 둘이 도는 그룹에 다른 방식의 컨슈머가 들어온다.
const mixed = async (name, raw) => {
  const topic = `mixed-${name}`;
  await fill(topic, 600);
  const old = [start({ topic, raw: EAGER }), start({ topic, raw: EAGER })];
  await Promise.all(old.map((w) => w.until('done')));
  const next = start({ topic, raw });
  await sleep(14_000);
  const seen = { took: next.told('took').at(-1) ?? null, done: next.told('done').length, all: new Set(doneOf([...old, next])).size, errors: next.told('error').slice(0, 3), oldErrors: old.flatMap((w) => w.told('error')).slice(0, 2) };
  await Promise.all([...old, next].map((w) => w.kill()));
  return seen;
};

const scenes = {
  eager: () => several(['eager', 'cooperative']),
  fixed: () => several(['fixed', 'kafkajs']),
  next: () => several(['next']),
  ending: async () => { const [term, kill] = await Promise.all([ending('SIGTERM'), ending('SIGKILL')]); return { term, kill }; },
  same: async () => { const [classic, next] = await Promise.all([sameId('classic', EAGER), sameId('next', NEXT)]); return { classic, next }; },
  mixed: async () => { const [cooperative, next] = await Promise.all([mixed('cooperative', COOPERATIVE), mixed('next', NEXT)]); return { cooperative, next }; },
  // 원고의 설정으로 들어가 읽고, 원고의 종료 처리로 나간다. 그룹과 시작 위치만 실습에 맞춘다.
  code: async () => {
    await fill('code', 20, 2);
    const chapter = openChapter('kafka/08-rebalance');
    const kafka = { consumer: ({ kafkaJS, ...raw }) => kafkaOf().consumer({ kafkaJS: { ...kafkaJS, fromBeginning: true }, ...raw }) };
    const { consumer } = await chapter.evaluate('새 방식으로 그룹에 들어가기', { kafka }, ['consumer']);
    let done = 0;
    await consumer.connect();
    await consumer.subscribe({ topic: 'code' });
    await consumer.run({ eachMessage: async () => { done += 1; } });
    await waitUntil(() => done === 20, '모두 처리함');
    const finished = new Promise((resolve) => {
      const process = { once: (signal, handler) => { if (signal === 'SIGTERM') handler(); }, exit: resolve };
      chapter.evaluate('배포가 끝내라고 할 때 할 일', { process, consumer });
    });
    return { exit: await finished, committed: await committedOf('stock', 'code') };
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
