// 실패한 메시지를 다루는 방법을 바꿔 가며 메시지가 어디로 갔는지 센다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { committedOf, createTopic, kafkaOf, readAll, report, sleep, waitUntil } from '../kafka-common/client.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const SESSION = 6000;
const range = (n) => Array.from({ length: n }, (_, i) => i);
const start = (options) => startWorker(new URL('./consumer.mjs', import.meta.url), [JSON.stringify(options)], { limit: 40_000 });
const fill = async (topic, orders, headersOf = () => ({})) => {
  await createTopic(topic);
  await createTopic(`${topic}.dlq`);
  const producer = kafkaOf().producer({ kafkaJS: { acks: -1 } });
  await producer.connect();
  await producer.send({ topic, messages: orders.map((order) => ({ key: '900001', value: JSON.stringify(order), headers: headersOf(order) })) });
  await producer.disconnect();
};
const idsOf = (records) => records.map(({ value }) => JSON.parse(value).id);
const doneOf = (worker) => worker.told('done').map(({ id }) => id);

const four = async (how) => {
  const topic = `four-${how}`;
  await fill(topic, range(10).map((id) => ({ id, amount: id === 2 ? -1 : 100 })));
  const worker = start({ topic, how, downAt: 5 });
  await worker.until('running');
  await sleep(6000);
  await worker.kill('SIGTERM');
  const done = doneOf(worker);
  const moved = idsOf(await readAll(`${topic}.dlq`));
  const committed = (await committedOf(topic, topic))[0] ?? 0;
  const lost = range(committed).filter((id) => !done.includes(id) && !moved.includes(id));
  return { done, moved, lost, left: 10 - committed };
};
const move = async (how) => {
  const topic = `move-${how}`;
  await fill(topic, [{ id: 0, amount: -1 }]);
  const first = start({ topic, how, stop: 'between' });
  await first.reached('between');
  await sleep(500);
  await first.kill();
  const second = start({ topic, how: 'split' });
  // 죽은 컨슈머의 세션이 끝나야 이어받는다.
  await sleep(SESSION + 4000);
  await second.kill('SIGTERM');
  const moved = await readAll(`${topic}.dlq`);
  return { count: moved.length, headers: moved[0]?.headers.map((header) => Object.entries(header).map(([name, value]) => [name, String(value)])).flat() };
};
const due = async (how, waits, { rival = false } = {}) => {
  const topic = `due-${how}-${waits.length}-${rival}`;
  const from = Date.now();
  await fill(topic, waits.map((wait, id) => ({ id, amount: 100 })), ({ id }) => ({ 'retry-at': String(from + waits[id]) }));
  const workers = [start({ topic, how })];
  await workers[0].until('got');
  if (rival) {
    await workers[0].kill('SIGTERM');
    workers.push(start({ topic, how }));
  }
  await sleep(Math.max(...waits) + 3000 - (Date.now() - from));
  const done = workers.flatMap((worker) => worker.told('done')).map(({ id, at }) => ({ id, late: at - from - waits[id] }));
  await Promise.all(workers.map((worker) => worker.kill('SIGTERM')));
  return { done, committed: (await committedOf(topic, topic))[0] };
};

const scenes = {
  four: async () => {
    const names = ['again', 'skip', 'all', 'split'];
    return Object.fromEntries(await Promise.all(names.map(async (how) => [how, await four(how)])));
  },
  move: async () => { const [after, before] = await Promise.all([move('moveThenCommit'), move('commitThenMove')]); return { after, before }; },
  due: async () => {
    const [returns, retry, mixed, taken] = await Promise.all([due('returns', [3000]), due('retry', [3000]), due('retry', [5000, 1000]), due('retry', [5000], { rival: true })]);
    return { returns, retry, mixed, taken };
  },
  order: async () => {
    const topic = 'order';
    await createTopic(`${topic}.retry`);
    await fill(topic, ['주문 생성', '결제 완료', '취소'].map((state, id) => ({ id, state, amount: 100 })));
    const worker = start({ topic, how: 'moves' });
    await waitUntil(() => worker.told('done').length === 3, '셋 다 처리함');
    await worker.kill('SIGTERM');
    return worker.told('done').map(({ state }) => state);
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
