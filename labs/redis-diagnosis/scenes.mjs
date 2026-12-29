// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 같은 시간 초과를 다른 원인으로 일으키고 같은 지표를 모은다.
import { once } from 'node:events';
import net from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { connect, host, infoOf, outcome, report, sleep, urlOf, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/19-diagnosis');
const LIMIT = 30;
const CHUNK = 1_000;
const range = (n) => Array.from({ length: n }, (_, i) => i);
const inChunks = async (count, send) => { for (const chunk of range(count / CHUNK)) await send(range(CHUNK).map((i) => chunk * CHUNK + i)); };
const callsOf = async (client) => Number((await infoOf(client, 'commandstats')).cmdstat_get?.match(/calls=(\d+)/)[1] ?? 0);
const slowNames = async (client) => (await client.sendCommand(['SLOWLOG', 'GET', '-1'])).map(([, , , [name]]) => name);
const within = (work, limit = LIMIT) => {
  const late = new Promise((_, reject) => { setTimeout(() => reject(new Error('시간 초과')), limit); });
  return Promise.race([work, late]);
};
const block = (ms) => { const until = performance.now() + ms; while (performance.now() < until); };

// 왕복마다 2ms쯤 걸리는 네트워크.
const openSlowNetwork = async () => {
  const server = net.createServer((client) => {
    const cache = net.connect(6379, 's1');
    const pass = (from, to) => from.on('data', (data) => setTimeout(() => to.write(data), 1)).on('error', () => {}).on('close', () => to.destroy());
    pass(client, cache);
    pass(cache, client);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return `redis://127.0.0.1:${server.address().port}`;
};

// 지표는 원인을 모르는 채로 모은다. watch는 지금 쓰기를 받는 서버를 본다.
const collect = async (watch, work) => {
  await watch.sendCommand(['SLOWLOG', 'RESET']);
  const before = await callsOf(watch);
  const { timed, loop } = await book.evaluate('기다린 시간과 이벤트 루프를 함께 남기기', { monitorEventLoopDelay, log: { info: (line) => lines.push(line) }, setInterval() {} }, ['timed', 'loop']);
  const lines = [];
  await sleep(50);
  loop.reset();
  const result = await outcome(timed('findProduct', work));
  await sleep(30);
  const loopMs = loop.max / 1e6;
  loop.disable();
  return { message: result.message, line: lines[0], loopMs, watch, before };
};
const finish = async ({ watch, before, ...rest }) => ({ ...rest, calls: await callsOf(watch) - before, slow: await slowNames(watch) });

const slowness = {
  async keys() {
    const [admin, client, watch] = [await connect(), await connect(), await connect()];
    await inChunks(1_000_000, (ids) => admin.mSet(ids.map((id) => [`product:${id}`, 'x'])));
    // KEYS의 응답은 버린다. 100만 개를 앱의 메모리에 쌓지 않는다.
    const socket = net.connect(6379, 's1');
    const answered = new Promise((resolve) => { socket.once('data', () => { socket.destroy(); resolve(); }); });
    const seen = await collect(watch, async () => {
      range(3).forEach(() => socket.write('*2\r\n$4\r\nKEYS\r\n$9\r\nproduct:*\r\n'));
      await sleep(5);
      return within(client.get('product:42'));
    });
    await answered;
    return finish(seen);
  },
  async trips() {
    const watch = await connect();
    const client = await connect({ url: await openSlowNetwork() });
    const seen = await collect(watch, () => within((async () => { for (const id of range(50)) await client.get(`product:${id}`); })()));
    await sleep(300);
    return finish(seen);
  },
  // 1번이 멈추고 2번이 이어받았지만 앱의 연결은 1번에 남아 있다.
  async oldAddress() {
    const [client, watch] = [await connect(), await connect({ url: urlOf(2) })];
    await host('pause', 1);
    const seen = await collect(watch, () => within(client.get('product:42')));
    const result = await finish(seen);
    await host('resume', 1);
    return result;
  },
  // 명령이 앱을 떠난 뒤 앱의 스레드를 막는다. 응답은 막힌 동안 중간 다리가 보낸다.
  async lateRead() {
    const shared = new SharedArrayBuffer(16);
    const [asked, sentAt] = [new Int32Array(shared, 0, 1), new Float64Array(shared, 8, 1)];
    const relay = new Worker(new URL('./relay.mjs', import.meta.url), { workerData: { shared, hold: 10 } });
    const [port] = await once(relay, 'message');
    const [client, watch] = [await connect({ url: `redis://127.0.0.1:${port}` }), await connect()];
    await watch.set('product:42', 'x');
    let reading;
    let freedAt;
    const seen = await collect(watch, () => {
      const before = Atomics.load(asked, 0);
      reading = client.get('product:42');
      const answer = within(reading);
      const blockWhenSent = () => {
        if (Atomics.load(asked, 0) === before) return setImmediate(blockWhenSent);
        block(150);
        freedAt = performance.timeOrigin + performance.now();
      };
      setImmediate(blockWhenSent);
      return answer;
    });
    const value = await reading;
    return { ...await finish(seen), value, sentBeforeRead: freedAt - sentAt[0] };
  },
};

const memoryOf = async (client) => {
  const info = await infoOf(client, 'memory');
  const { db0 = '' } = await infoOf(client, 'keyspace');
  const [keys, expires] = ['keys', 'expires'].map((name) => Number(db0.match(new RegExp(`${name}=(\\d+)`))?.[1] ?? 0));
  return { keys, noTtl: keys - expires, data: Number(info.used_memory_dataset), used: Number(info.used_memory), clients: Number(info.mem_clients_normal), rss: Number(info.used_memory_rss) };
};
const VALUE = 'x'.repeat(200);
const growth = {
  noTtl: (client) => inChunks(50_000, (ids) => client.mSet(ids.map((id) => [`view:${id}`, VALUE]))),
  bigKey: (client) => inChunks(50_000, (ids) => client.hSet('cart:all', Object.fromEntries(ids.map((id) => [id, VALUE])))),
  async buffer(client) {
    const socket = net.connect(6379, 's1');
    await new Promise((resolve) => { socket.once('connect', resolve); });
    socket.pause();
    socket.write('*2\r\n$3\r\nGET\r\n$3\r\nrow\r\n'.repeat(3_000));
    await waitUntil(async () => await callsOf(client) >= 3_000, '모두 실행됨');
    await sleep(1_500); // 연결마다의 메모리는 주기 작업이 나눠서 센다.
  },
  async halfGone(client) {
    for (const chunk of range(50)) await client.unlink(range(CHUNK).map((i) => `old:${chunk * CHUNK * 2 + i * 2}`));
    await waitUntil(async () => (await infoOf(client, 'memory')).lazyfree_pending_objects === '0', '뒤에서 비우기가 끝남');
    await sleep(500);
  },
};
const memory = async (kind) => {
  const client = await connect();
  await client.set('row', 'x'.repeat(10_000));
  if (kind === 'halfGone') await inChunks(100_000, (ids) => Promise.all(ids.map((id) => client.set(`old:${id}`, VALUE, { EX: 3600 }))));
  else await inChunks(1_000, (ids) => Promise.all(ids.map((id) => client.set(`base:${id}`, VALUE, { EX: 3600 }))));
  await sleep(300);
  const before = await memoryOf(client);
  await growth[kind](client);
  await sleep(300);
  const after = await memoryOf(client);
  const biggest = Number(await client.sendCommand(['MEMORY', 'USAGE', 'cart:all', 'SAMPLES', '0']) ?? 0);
  return { before, after, biggest };
};
// 원고의 명령이 그 이름의 줄을 돌려주는지 본다.
const fields = async () => {
  const client = await connect();
  await client.set('a', '1');
  const info = Object.assign({}, ...await Promise.all(['memory', 'keyspace', 'stats', 'clients', 'persistence', 'replication'].map((section) => infoOf(client, section))));
  return Object.keys(info);
};

const [mode, ...args] = process.argv.slice(2);
report(await ({ slow: (kind) => slowness[kind](), memory, fields })[mode](...args));
process.exit(0);
