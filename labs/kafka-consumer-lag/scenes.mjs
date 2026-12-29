// 컨슈머 수, 파티션 안의 동시 처리, 몰린 키를 바꿔 처리한 수와 랙을 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import { committedOf, createTopic, kafkaOf, offsetsOf, report, sleep, waitUntil } from '../kafka-common/client.mjs';
import { startWorker } from '../kafka-common/worker.mjs';

const range = (n) => Array.from({ length: n }, (_, i) => i);
const start = (options) => startWorker(new URL('./worker.mjs', import.meta.url), [JSON.stringify(options)], { limit: 60_000 });
const fill = async (topic, messages, partitions) => {
  await createTopic(topic, { partitions });
  const producer = kafkaOf().producer({ kafkaJS: { acks: -1 } });
  await producer.connect();
  await producer.send({ topic, messages });
  await producer.disconnect();
};
const doneOf = (workers) => workers.flatMap((w) => w.told('done'));
// 파티션마다 지금 맡은 컨슈머
const ownersOf = (workers, partitions) => range(partitions).map((partition) => workers.findIndex((w) => w.told('assigned').at(-1).includes(partition)));
const lagOf = async (topic) => {
  const [ends, committed] = [await offsetsOf(topic), await committedOf(topic, topic)];
  return Object.fromEntries(Object.entries(ends).map(([partition, { high }]) => [partition, high - (committed[partition] ?? 0)]));
};

// 모두 자리를 잡은 뒤 5초 동안 처리한 수
const rate = async (name, count, options = {}) => {
  const topic = `rate-${name}`;
  await fill(topic, range(9000).map((n) => ({ value: String(n), partition: n % 3 })), 3);
  const workers = range(count).map(() => start({ topic, ...options }));
  await Promise.all(workers.map((w) => w.until('running')));
  await waitUntil(() => new Set(doneOf(workers).map((at) => at.split(':')[0])).size === 3, '세 파티션 모두 읽음');
  await sleep(3000);
  const from = workers.map((w) => w.told('done').length);
  await sleep(5000);
  const each = workers.map((w, i) => w.told('done').length - from[i]);
  await Promise.all(workers.map((w) => w.kill()));
  return { each, total: each.reduce((a, b) => a + b, 0) };
};

const scenes = {
  rate: async () => {
    const seen = {};
    for (const [name, count, options] of [['three', 3], ['six', 6], ['together', 3, { how: 'together' }]]) seen[name] = await rate(name, count, options);
    return seen;
  },
  // 3번이 끝나지 않는 동안 뒤의 것을 끝낸 뒤 강제로 끝내고, 다시 띄운다.
  stuck: async () => {
    const topic = 'stuck';
    await fill(topic, range(40).map((n) => ({ value: String(n) })), 1);
    const first = start({ topic, how: 'together', stuck: '0:3' });
    await waitUntil(() => first.told('done').length >= 10, '뒤의 것을 끝냄').catch(() => {});
    await sleep(1500);
    const finished = first.told('done').map((at) => Number(at.slice(2))).sort((a, b) => a - b);
    const committed = (await committedOf(topic, topic))[0] ?? null;
    await first.kill();
    const second = start({ topic, how: 'together' });
    await waitUntil(() => second.told('done').length === 40 - (committed ?? 0), '나머지를 끝냄');
    const again = second.told('done').map((at) => Number(at.slice(2)));
    await second.kill('SIGTERM');
    return { finished, committed, twice: finished.filter((n) => again.includes(n)), left: (await committedOf(topic, topic))[0] };
  },
  // 메시지의 절반이 판매자 하나의 것이다. 파티션 6개와 12개에서 랙이 어디에 남는지 본다.
  skew: async () => {
    const run = async (partitions, consumers) => {
      const topic = `skew-${partitions}`;
      const messages = range(3000).map((n) => ({ key: n % 2 ? 'seller-1' : `seller-${2 + (n * 7919) % 997}`, value: String(n) }));
      await fill(topic, messages, partitions);
      const sizes = Object.values(await offsetsOf(topic)).map(({ high }) => high);
      const workers = range(consumers).map(() => start({ topic, cost: 10 }));
      await waitUntil(() => doneOf(workers).length > 2000, '많이 처리함', 60_000);
      await sleep(3000);
      const lag = Object.values(await lagOf(topic));
      const owners = ownersOf(workers, partitions);
      await Promise.all(workers.map((w) => w.kill()));
      return { sizes, lag, owners };
    };
    return { six: await run(6, 6), twelve: await run(12, 6) };
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
