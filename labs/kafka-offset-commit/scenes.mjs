// 커밋하는 때와 죽는 자리를 바꿔 다시 받는 번호를 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { committedOf, createTopic, host, kafkaOf, report, sleep, waitUntil } from '../kafka-common/client.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const start = (options) => {
  const worker = startWorker(new URL('./consumer.mjs', import.meta.url), [JSON.stringify(options)]);
  return { ...worker, leave: () => worker.send({ type: 'leave' }) };
};
const fill = async (topic, count) => {
  await createTopic(topic);
  const producer = kafkaOf().producer({ kafkaJS: { acks: -1 } });
  await producer.connect();
  await producer.send({ topic, messages: Array.from({ length: count }, (_, i) => ({ value: String(i) })) });
  await producer.disconnect();
};
// 새로 받은 것이 멎을 때까지 기다린다.
const settled = async (worker) => {
  let before = -1;
  while (worker.told('got').length !== before) { before = worker.told('got').length; await sleep(1200); }
};
let made = 0;

// 정한 자리에서 강제로 끝내고 다시 띄운다.
const crash = async ({ count = 6, ...options }) => {
  const topic = `commit-${process.pid}-${Date.now()}-${made += 1}`;
  await fill(topic, count);
  const first = start({ ...options, topic });
  await first.reached(options.stop).catch((error) => { throw new Error(`${JSON.stringify(options)} ${JSON.stringify(first.told('got'))} ${error.message}`); });
  // 커밋 요청이 브로커에 닿을 시간을 준다. 기준 클라이언트는 닿기 전에도 완료로 돌아온다(unconfirmed).
  await sleep(500);
  await first.kill();
  const committed = (await committedOf(topic, topic))[0] ?? null;
  const second = start({ ...options, topic, stop: undefined });
  await second.until('running');
  if (committed !== count) await second.until('got');
  await settled(second);
  await second.kill();
  const done = [...first.told('done'), ...second.told('done')];
  return { committed, first: first.told('got'), again: [...new Set(second.told('got'))], done };
};
const together = async (cases) => {
  const seen = {};
  const names = Object.keys(cases);
  for (let i = 0; i < names.length; i += 3) {
    const part = names.slice(i, i + 3);
    (await Promise.all(part.map((name) => crash(cases[name])))).forEach((result, n) => { seen[part[n]] = result; });
  }
  return seen;
};

const scenes = {
  order: () => together({
    during: { how: 'manuscript', stop: 'before:3' },
    after: { how: 'manuscript', stop: 'after:3' },
    committed: { how: 'after', stop: 'committed:3' },
    before: { how: 'before', stop: 'before:3' },
    auto: { how: 'auto', stop: 'before:3' },
    autoKafkajs: { how: 'auto', stop: 'before:3', client: 'kafkajs' },
    afterKafkajs: { how: 'after', stop: 'after:3', client: 'kafkajs' },
  }),
  // 브로커를 멈춘 채 커밋을 기다린다. 완료로 돌아오면 브로커의 확인과 무관하다.
  unconfirmed: async () => {
    const seen = {};
    for (const client of ['confluent', 'kafkajs']) {
      const topic = `unconfirmed-${client}`;
      await fill(topic, 1);
      const isKafkajs = client === 'kafkajs';
      const consumer = isKafkajs ? kafkaOf(client).consumer({ groupId: topic }) : kafkaOf(client).consumer({ kafkaJS: { groupId: topic, fromBeginning: true, autoCommit: false } });
      await consumer.connect();
      await consumer.subscribe({ topic, ...(isKafkajs ? { fromBeginning: true } : {}) });
      const answered = new Promise((resolve) => {
        consumer.run({ ...(isKafkajs ? { autoCommit: false } : {}), eachMessage: async ({ partition }) => {
          await host('pause');
          const commit = consumer.commitOffsets([{ topic, partition, offset: '1' }]).then(() => '완료', (error) => error.name);
          resolve(await Promise.race([commit, sleep(2000).then(() => '기다리는 중')]));
          await host('resume');
          await commit;
        } });
      });
      seen[client] = await answered;
      await waitUntil(async () => (await committedOf(topic, topic).catch(() => ({})))[0] === 1, '커밋이 남음');
      await consumer.disconnect();
    }
    return seen;
  },
  // 2번이 늘 실패한다. 나머지를 끝내고 커밋이 나간 뒤에 죽이고 다시 띄운다.
  failure: async () => {
    const seen = {};
    const cases = [['swallows', 'confluent'], ['forgets', 'confluent'], ['swallows', 'kafkajs'], ['forgets', 'kafkajs']];
    await Promise.all(cases.map(async ([how, client]) => {
      const topic = `fail-${how}-${client}`;
      await fill(topic, 5);
      const options = { how, topic, client, interval: 200 };
      const first = start(options);
      await first.until('done', (n) => n === 4);
      await sleep(1000);
      await first.kill();
      const committed = (await committedOf(topic, topic))[0];
      const second = start(options);
      await second.until('running');
      await settled(second);
      await second.kill();
      seen[`${how}-${client}`] = { committed, first: first.told('done'), again: second.told('got') };
    }));
    return seen;
  },
  thrown: async () => {
    const seen = {};
    await Promise.all(['confluent', 'kafkajs'].map(async (client) => {
      const topic = `throw-${client}`;
      await fill(topic, 5);
      const worker = start({ how: 'throws', topic, client, interval: 200 });
      await waitUntil(() => worker.told('got').filter((n) => n === 2).length >= 3, '2번을 되풀이함');
      await sleep(500);
      await worker.kill();
      const committed = (await committedOf(topic, topic))[0];
      const again = start({ how: 'throws', topic, client, interval: 200 });
      seen[client] = { got: worker.told('got').slice(0, 5), committed, again: await again.until('got') };
      await again.kill();
    }));
    return seen;
  },
  // 커밋하지 않아도 돌고 있는 동안은 이어서 읽는다. 제대로 닫으면 끝낸 곳까지 커밋한다.
  running: async () => {
    const seen = {};
    await Promise.all(['confluent', 'kafkajs'].map(async (client) => {
      const never = `never-${client}`;
      await fill(never, 5);
      const reader = start({ how: 'never', topic: never, client });
      await reader.until('done', (n) => n === 4);
      await settled(reader);
      await reader.kill();
      const closed = `closed-${client}`;
      await fill(closed, 3);
      const worker = start({ how: 'auto', topic: closed, client });
      await worker.until('done', (n) => n === 2);
      await worker.leave();
      await worker.exited;
      seen[client] = { got: reader.told('got'), committed: (await committedOf(never, never))[0] ?? null, closed: (await committedOf(closed, closed))[0] ?? null };
    }));
    return seen;
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
