// 클러스터 장면. node scenes.mjs <장면>. 마지막 줄에 결과를 JSON으로 적는다.
import { LRUCache } from 'lru-cache';
import { createCluster } from 'redis';
import { connect, infoOf, outcome, report, urlOf, waitUntil } from '../redis-common/client.mjs';
import { connectCluster, openCluster } from '../redis-common/cluster.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';
import { fill, HOT, inTurns, pick, products, randomOf, requests, valueOf } from './load.mjs';

const book = openChapter('redis/17-hot-keys');
const READS = 20_000;
// 표본이 1%뿐이라 조회가 적으면 맨 위 키의 몫이 흔들린다.
const CAUSE_READS = 200_000;
const random = randomOf(17);

// 장면마다 샤드 수가 다르므로, 앞 장면의 클러스터를 풀고 다시 만든다.
const SERVERS = Number(process.env.SERVERS);
const reset = async (node) => {
  // 프라이머리는 키가 남아 있으면 초기화를 거절한다. 레플리카는 비우기를 거절하지만 초기화할 때 스스로 비운다.
  await node.sendCommand(['FLUSHALL']).catch((error) => { if (!error.message.startsWith('READONLY')) throw error; });
  await node.sendCommand(['CLUSTER', 'RESET', 'HARD']);
};
const openShards = async (primaries, replicas = 0) => {
  const servers = await Promise.all(Array.from({ length: SERVERS }, (_, i) => connect({ url: urlOf(i + 1) })));
  for (const server of servers) await reset(server);
  const { clients, ids } = await openCluster(primaries + replicas, { owners: primaries });
  const followers = clients.slice(primaries);
  await Promise.all(followers.map((node, i) => node.sendCommand(['CLUSTER', 'REPLICATE', ids[i]])));
  await Promise.all(followers.map((node) => waitUntil(async () => (await infoOf(node, 'replication')).master_link_status === 'up', '복제', 30_000)));
  // 클라이언트는 1번 서버의 슬롯 목록으로 레플리카를 안다. 소식이 퍼지기 전에 연결하면 프라이머리만 읽는다.
  const listed = async () => (await clients[0].sendCommand(['CLUSTER', 'SLOTS'])).every(([, , ...nodes]) => nodes.length === 1 + replicas / primaries);
  await waitUntil(listed, '슬롯 목록에 레플리카가 오름', 30_000);
  return clients;
};

const callsOf = (stats, name) => Number(stats[`cmdstat_${name}`]?.match(/calls=(\d+)/)?.[1] ?? 0);
const readOne = async (node) => {
  const [commands, stats] = [await infoOf(node, 'commandstats'), await infoOf(node, 'stats')];
  return { reads: callsOf(commands, 'get'), writes: callsOf(commands, 'incr'), bytes: Number(stats.total_net_output_bytes) };
};
// 두 번 읽어 뺀다.
const during = async (nodes, work) => {
  const before = await Promise.all(nodes.map(readOne));
  await work();
  const after = await Promise.all(nodes.map(readOne));
  return after.map((now, i) => Object.fromEntries(Object.keys(now).map((key) => [key, now[key] - before[i][key]])));
};
const start = async (primaries, replicas = 0, options = {}) => {
  const nodes = await openShards(primaries, replicas);
  const cluster = await connectCluster(options);
  await fill(cluster, products, () => valueOf(random, 100));
  return { nodes, cluster };
};
const readsOf = (servers) => servers.map((s) => s.reads);

// 앱 서버 20대가 저마다 1초짜리 로컬 캐시를 둔다. 10초 동안의 조회를 시계를 옮겨 가며 보낸다.
const APPS = 20;
const SECONDS = 10;
class Cache extends LRUCache {
  constructor(options) { super({ ...options, ttlResolution: 0, perf: { now: () => clock.now } }); }
}
const clock = { now: 1_000_000 };
const openApps = (cluster, hot) => Promise.all(Array.from({ length: APPS }, () => book.evaluate('1초만 두는 로컬 캐시', {
  LRUCache: Cache,
  readRemote: (id) => { if (`product:${id}` === HOT) hot.reads += 1; return cluster.get(`product:${id}`); },
}, ['findProduct'])));

const reads = {
  async plain(primaries) {
    const { nodes, cluster } = await start(Number(primaries));
    return during(nodes, () => inTurns(requests(READS, 0.5, random), (key) => cluster.get(key)));
  },
  async replicas() {
    const nodes = await openShards(3, 3);
    const { cluster } = await book.evaluate('레플리카에서도 읽기', { createCluster, rootNodes: [{ url: urlOf(1) }] }, ['cluster']);
    await cluster.connect();
    await fill(cluster, products, () => valueOf(random, 100));
    return during(nodes, () => inTurns(requests(READS, 0.5, random), (key) => cluster.get(key)));
  },
  async copies() {
    const { nodes, cluster } = await start(6);
    const { names, readHot, forgetHot, copiesOf } = await book.evaluate('샤드마다 복사본 두기', { cluster }, ['names', 'readHot', 'forgetHot', 'copiesOf']);
    const original = await cluster.get(HOT);
    await Promise.all(names.map((name) => cluster.set(name, original)));
    const same = (await Promise.all(Array.from({ length: 50 }, readHot))).every((value) => value === original);
    const tagged = await outcome(copiesOf('product:{42}'));
    const servers = await during(nodes, () => inTurns(requests(READS, 0.5, random), (key) => (key === HOT ? readHot() : cluster.get(key))));
    await forgetHot();
    const left = (await Promise.all([HOT, ...names].map((name) => cluster.get(name)))).filter(Boolean).length;
    return Object.assign(servers, { extra: { names, left, same, tagged: tagged.message } });
  },
  async local() {
    const { nodes, cluster } = await start(6);
    const hot = { reads: 0 };
    const apps = await openApps(cluster, hot);
    const servers = await during(nodes, () => inTurns(requests(READS, 0.5, random), (key, i) => {
      clock.now = 1_000_000 + Math.floor((i * SECONDS * 1000) / READS);
      return apps[Math.floor(random() * APPS)].findProduct(key.split(':')[1]);
    }));
    return Object.assign(servers, { extra: { hotReads: hot.reads, perSecond: hot.reads / SECONDS } });
  },
};

// 진단에 넣을 값. 앱이 고른 1%와 서버마다의 차이뿐이다.
const observe = async (nodes, cluster, sends) => {
  const { note, takeTop } = await book.evaluate('앱에서 1%만 골라 키 세기', { log: { info() {} }, setInterval() {} }, ['note', 'takeTop']);
  const servers = await during(nodes, () => inTurns(sends, ([command, key]) => { note(command, key); return cluster[command](key); }));
  return { servers, sample: takeTop() };
};
const half = (random_, hot) => Array.from({ length: CAUSE_READS }, () => (random_() < 0.5 ? hot() : ['get', pick(random_)]));
const causes = {
  hotRead: () => half(random, () => ['get', HOT]),
  hotWrite: () => half(random, () => ['incr', 'views:42']),
  // 서버마다 조회가 더 많아도 몰린 키는 쓰기다.
  mixedWrite: () => Array.from({ length: CAUSE_READS }, () => (random() < 0.13 ? ['incr', 'views:42'] : ['get', pick(random)])),
  // 한 키에 읽기와 쓰기가 반씩 몰린다. 따로 세면 절반만 빠져 여러 키가 모인 것으로 보인다.
  bothWays: () => half(random, () => [random() < 0.5 ? 'incr' : 'get', 'views:42']),
  wideTag: () => half(random, () => ['get', `cart:{shop}:${1 + Math.floor(random() * 5000)}`]),
  bigReply: () => Array.from({ length: CAUSE_READS }, () => (random() < 0.02 ? ['get', 'page:home'] : ['get', pick(random)])),
  even: () => Array.from({ length: CAUSE_READS }, () => ['get', pick(random)]),
};

const scenes = {
  async reads(name, ...args) {
    const servers = await reads[name](...args);
    const calls = readsOf(servers);
    return { calls, total: calls.reduce((a, b) => a + b, 0), busiest: Math.max(...calls), ...servers.extra };
  },
  async cause(name) {
    const { nodes, cluster } = await start(6);
    await cluster.set('page:home', valueOf(random, 30_000));
    if (name === 'wideTag') await fill(cluster, Array.from({ length: 5000 }, (_, i) => `cart:{shop}:${i + 1}`), () => valueOf(random, 100));
    return observe(nodes, cluster, causes[name]());
  },
  async counter(kind) {
    const { nodes, cluster } = await start(6);
    const { addView, readViews } = await book.evaluate('카운터를 여러 키로 쪼개기', { cluster }, ['addView', 'readViews']);
    const add = kind === 'split' ? () => addView(42) : () => cluster.incr('views:42');
    const servers = await during(nodes, () => inTurns(Array.from({ length: 10_000 }), add));
    const none = await readViews(7);
    return { writes: servers.map((s) => s.writes), sum: kind === 'split' ? await readViews(42) : Number(await cluster.get('views:42')), none };
  },
  // 재고 20개를 네 조각으로 나누고, 조각을 고른 주문은 그 조각만 본다.
  async stock() {
    const { cluster } = await start(6);
    const PARTS = 4;
    await Promise.all(Array.from({ length: PARTS }, (_, n) => cluster.set(`stock:42:${n}`, 5)));
    const TAKE = "if tonumber(redis.call('GET', KEYS[1])) > 0 then return redis.call('DECR', KEYS[1]) end return -1";
    const orders = Array.from({ length: 6 }, () => cluster.eval(TAKE, { keys: ['stock:42:0'] }));
    const results = await Promise.all(orders);
    const left = (await Promise.all(Array.from({ length: PARTS }, (_, n) => cluster.get(`stock:42:${n}`)))).reduce((a, b) => a + Number(b), 0);
    return { rejected: results.filter((r) => r === -1).length, left };
  },
};
report(await scenes[process.argv[2]](...process.argv.slice(3)));
process.exit(0);
