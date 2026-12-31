// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 배경 치우기를 껐다 켜서 순서를 정하고, 읽은 때는 RESTORE로 정한다.
import { connect, infoOf, outcome, report, sleep, urlOf, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const CHUNK = 1_000;
const MIB = 1024 ** 2;
const client = await connect();
const range = (n) => Array.from({ length: n }, (_, i) => i);
const setSweep = (on) => client.sendCommand(['DEBUG', 'SET-ACTIVE-EXPIRE', on ? '1' : '0']);
const stat = async (name, section = 'stats') => Number((await infoOf(client, section))[name]);
const inChunks = async (count, send) => {
  for (const chunk of range(count / CHUNK)) await Promise.all(range(CHUNK).map((i) => send(chunk * CHUNK + i)));
};
// 만료를 물어보기만 해도 지난 키는 지워지므로, 키를 건드리지 않고 시각으로 기다린다.
const passed = (at) => sleep(Math.max(0, at - Date.now()) + 50);
const reset = async () => {
  await setSweep(true);
  await client.configSet({ maxmemory: '0', 'maxmemory-policy': 'noeviction' });
  await client.flushAll();
  await client.sendCommand(['CONFIG', 'RESETSTAT']);
};

const book = openChapter('redis/06-ttl');
const UNITS = { 초: 1, 분: 60 };
const secondsOf = (cell) => {
  const [, amount, unit] = (cell.text ?? cell).match(/(\d+)(초|분)/) ?? [null, 0, '초'];
  return Number(amount) * UNITS[unit];
};
// 원고의 그림에 적힌 여섯 키: 남은 만료(초)와 마지막으로 읽은 뒤 지난 시간(초).
const SIX = Object.fromEntries(book.figureOf('정책을 바꾸면 여섯 키 가운데 무엇이 먼저 사라질까?').states[0].rows.map(({ label, cells }) => [label, cells.map(secondsOf)]));
// 인자로 큰 값을 보내면 그 버퍼도 메모리에 세므로, 값은 서버 안에서 만든다.
const grow = (key) => client.setRange(key, MIB - 1, 'x');
const fillSix = async () => {
  await grow('seed');
  const payload = await client.sendCommand(['DUMP', 'seed'], { typeMapping: { 36: Buffer } });
  await client.del('seed');
  for (const [key, [ttl, idle]] of Object.entries(SIX)) await client.sendCommand(['RESTORE', key, String(ttl * 1000), payload, 'IDLETIME', String(idle)]);
};

const modes = {
  async defaults() {
    const names = ['hz', 'active-expire-effort', 'maxmemory', 'maxmemory-policy', 'maxmemory-samples'];
    return Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await client.configGet(name))[name]])));
  },
  // 배경 치우기를 끄면 시각이 지난 키가 남는다. 읽은 키만 지워지고, 켜면 나머지가 지워진다.
  async lazyAndSweep() {
    await reset();
    await setSweep(false);
    const events = [];
    const watcher = await connect();
    await client.configSet('notify-keyspace-events', 'Ex');
    await watcher.subscribe('__keyevent@0__:expired', (key) => events.push(key));
    const at = Date.now() + 300;
    await Promise.all(range(100).map((i) => client.set(`batch:${i}`, 'x', { PXAT: at })));
    await passed(at);
    const left = [await client.dbSize()];
    const silent = events.length;
    const read = await client.get('batch:0');
    left.push(await client.dbSize());
    await waitUntil(() => events.length === 1, '읽은 키의 알림');
    await setSweep(true);
    await waitUntil(async () => (await client.dbSize()) === 0, '배경에서 치움');
    left.push(await client.dbSize());
    await waitUntil(() => events.length === 100, '나머지 알림');
    await client.configSet('notify-keyspace-events', '');
    return { left, read, silent, first: events[0], events: events.length };
  },
  // 만료된 키의 비율이 다를 때, 같은 시간 뒤에 남은 만료된 키의 수.
  async share(expired, alive, seconds) {
    await reset();
    await setSweep(false);
    const [gone, kept] = [Number(expired), Number(alive)];
    await inChunks(kept, (i) => client.set(`page:${i}`, 'x', { EX: 36_000 }));
    await inChunks(gone, (i) => client.set(`batch:${i}`, 'x', { PX: 1 }));
    await passed(Date.now());
    const start = (await client.dbSize()) - kept;
    await setSweep(true);
    const left = [];
    for (const _ of range(Number(seconds) * 2)) { await sleep(500); left.push((await client.dbSize()) - kept); }
    return { start, left, stale: await stat('expired_stale_perc'), capped: await stat('expired_time_cap_reached_count') };
  },
  // 20%가 만료됐을 때 1초에 훑는 횟수(hz)와 노력(effort)을 바꿔 지운 수를 견준다. 시간 예산을 다 썼는지도 본다.
  async pace(hz, effort, expired = '100000', alive = '400000') {
    await reset();
    await client.configSet({ hz, 'active-expire-effort': effort });
    const { left, start, stale, capped } = await modes.share(expired, alive, 5);
    await client.configSet({ hz: '10', 'active-expire-effort': '1' });
    return { hz, effort, removed: start - left.at(-1), left, stale, capped };
  },
  // 키 여섯 개에서 정책마다 먼저 지워지는 키. 한도를 넘긴 일곱째 쓰기와 그다음 명령을 나눠 본다.
  // 축출 후보를 모아 둔 자리는 정책을 바꿔도 남으므로, 정책마다 새 서버에서 부른다.
  async evict(policy, only = 'all') {
    await reset();
    await client.configSet({ 'maxmemory-policy': policy, 'maxmemory-samples': '64', 'notify-keyspace-events': 'Ee' });
    await fillSix();
    if (only === 'noTtl') for (const key of Object.keys(SIX)) await client.persist(key);
    const events = [];
    const watcher = await connect();
    await watcher.subscribe('__keyevent@0__:evicted', (key) => events.push(key));
    const limit = (await stat('used_memory', 'memory')) + MIB / 2;
    await client.configSet('maxmemory', String(limit));
    const seventh = await outcome(grow('product:7'));
    await sleep(300);
    const right = [...events];
    const said = async (promise) => { const { ok, value, message } = await promise; if (!ok && !message.startsWith('OOM')) throw new Error(message); return ok ? value : 'OOM'; };
    const next = await said(outcome(client.set('small', 'x')));
    const get = await said(outcome(client.strLen('config:shop')));
    const incr = await said(outcome(client.incr('count')));
    const evicted = [...events];
    const del = await said(outcome(client.del('product:7')));
    const again = await said(outcome(client.set('small', 'x')));
    return { seventh: seventh.ok, right, next, get, incr, evicted, del, again };
  },
  // 상황: 10분 전에 읽은 상품 키가 있는 서버에 배치가 한도를 넘게 넣는다. 배치의 서버를 나누면 상품은 그대로다.
  async batch(target) {
    const products = 1_000;
    const batchClient = await connect({ url: urlOf(Number(target)) });
    await reset();
    await batchClient.flushAll();
    const payload = await (async () => { await client.set('seed', 'x'.repeat(1_000)); return client.sendCommand(['DUMP', 'seed'], { typeMapping: { 36: Buffer } }); })();
    await client.del('seed');
    await Promise.all(range(products).map((i) => client.sendCommand(['RESTORE', `product:${i}`, '3000000', payload, 'IDLETIME', '600'])));
    for (const server of [client, batchClient]) {
      const used = Number((await infoOf(server, 'memory')).used_memory);
      // 배치를 옮긴 뒤 상품 서버는 allkeys-lru다.
      const policy = server === client && Number(target) !== 1 ? 'allkeys-lru' : 'volatile-lru';
      await server.configSet({ 'maxmemory-policy': policy, maxmemory: String(used + 8 * MIB) });
    }
    const five = Math.floor(Date.now() / 1000) + 3_600;
    await inChunks(20_000, (i) => batchClient.set(`batch:${i}`, 'x'.repeat(1_000), { EXAT: five }));
    const alive = await client.sendCommand(['EXISTS', ...range(products).map((i) => `product:${i}`)]);
    return { products, alive: Number(alive), evicted: Number((await infoOf(batchClient, 'stats')).evicted_keys), expired: await stat('expired_keys') };
  },
  // 원고의 세션 연장 코드: 처음 만든 때부터의 상한을 넘겨 늦추지 않는다.
  async session(age) {
    await reset();
    const now = Math.floor(Date.now() / 1000);
    const session = { createdAt: now - Number(age) };
    await client.set('session:7', JSON.stringify(session), { EX: 60 });
    await book.evaluate('세션의 만료를 늦추되 상한을 두기', { client, key: 'session:7', session, now }, []);
    return { ttl: await client.ttl('session:7') };
  },
  // 정상 상태: 만료도 축출도 없는 서버의 진단 값.
  async normal() {
    await reset();
    await inChunks(1_000, (i) => client.set(`page:${i}`, 'x', { EX: 3_600 }));
    const [stats, memory, keyspace] = [await infoOf(client, 'stats'), await infoOf(client, 'memory'), await infoOf(client, 'keyspace')];
    return { expired: stats.expired_keys, evicted: stats.evicted_keys, stale: stats.expired_stale_perc, capped: stats.expired_time_cap_reached_count, maxmemory: memory.maxmemory, policy: memory.maxmemory_policy, keyspace: keyspace.db0 };
  },
  // 값을 고치는 명령마다 만료가 남는지.
  async rewrite() {
    await reset();
    const after = async (prepare, change) => { await client.del('k'); await prepare(); await client.expire('k', 3600); await change(); return client.ttl('k'); };
    const string = () => client.set('k', '1');
    return {
      SET: await after(string, () => client.set('k', '2')),
      KEEPTTL: await after(string, () => client.set('k', '2', { KEEPTTL: true })),
      INCR: await after(string, () => client.incr('k')),
      HSET: await after(() => client.hSet('k', 'a', '1'), () => client.hSet('k', 'a', '2')),
      GET: await after(string, () => client.get('k')),
      GETEX: await after(string, () => client.getEx('k', { type: 'EX', value: 7200 })),
      EXPIRE: await after(string, () => client.expire('k', 7200)),
    };
  },
  // 재시작 앞뒤로 나눠 부른다. short는 서버가 꺼져 있는 동안 만료된다.
  async beforeRestart() {
    await client.set('long', 'x', { EX: 3_600 });
    await client.set('short', 'x', { EX: 3 });
    return { at: await client.expireTime('long') };
  },
  async afterRestart() {
    return { at: await client.expireTime('long'), short: await client.exists('short') };
  },
};
const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
