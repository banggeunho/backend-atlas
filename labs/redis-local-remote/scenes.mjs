// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 앱 서버는 프로세스가 아니라 저마다 로컬 캐시를 가진 객체다.
import { LRUCache } from 'lru-cache';
import { connect, infoOf, report, sleep, waitUntil } from '../redis-common/client.mjs';
import { createFakeDb } from '../redis-common/fake-db.mjs';
import { evaluate, openChapter } from '../redis-common/manuscript.mjs';

const KEY = 'product:42';
const book = openChapter('redis/01-local-remote');
// 실행마다 같은 순서가 나오는 난수(mulberry32).
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
};
const range = (n) => Array.from({ length: n }, (_, i) => i);
const client = await connect();
const newDb = () => createFakeDb({ 42: { name: '운동화', price: 10_000 } });

// 원고의 두 단계 조회 코드를 그대로 쓰고, 로컬 캐시만 시험에 맞는 것으로 바꾼다.
const bothServer = async (db, options = {}) => {
  const local = new LRUCache({ max: 10_000, ttl: 10_000, ...options });
  const { findProduct } = await book.evaluate('로컬 → 원격 → DB 순서로 찾기', { client, local, loadFromDb: db.find }, ['findProduct']);
  return { find: findProduct, local };
};
const localServer = async (db) => {
  const local = new LRUCache({ max: 10_000, ttl: 10_000 });
  const load = async (id) => { const row = await db.find(id); local.set(id, row); return row; };
  return { find: async (id) => local.get(id) ?? load(id), local };
};
const remoteServer = async (db) => {
  const load = async (id) => { const row = await db.find(id); await client.set(`product:${id}`, JSON.stringify(row), { EX: 60 }); return row; };
  return { find: async (id) => JSON.parse(await client.get(`product:${id}`)) ?? load(id) };
};
const KINDS = { local: localServer, remote: remoteServer, both: bothServer };
const openServers = (kind, count, db) => Promise.all(range(count).map(() => KINDS[kind](db)));

const remoteGets = async () => Number((await infoOf(client, 'commandstats')).cmdstat_get?.match(/calls=(\d+)/)[1] ?? 0);
const reset = async () => { await client.flushAll(); await client.sendCommand(['CONFIG', 'RESETSTAT']); };
// 요청을 한 건씩, 앱 서버를 돌아가며 보낸다.
const visit = async (servers, requests) => {
  const prices = [];
  for (const i of range(requests)) prices.push((await servers[i % servers.length].find(42)).price);
  return prices;
};

const modes = {
  async spread(kind, count, requests) {
    await reset();
    const db = newDb();
    await visit(await openServers(kind, Number(count), db), Number(requests));
    return { db: db.reads, remote: await remoteGets() };
  },
  // 앞의 두 대는 가격이 바뀌기 전에, 뒤의 두 대는 바뀐 뒤에 처음 조회한다.
  async differ(kind) {
    await reset();
    const db = newDb();
    const servers = await openServers(kind, 4, db);
    await visit(servers.slice(0, 2), 2);
    await db.save(42, { name: '운동화', price: 12_000 });
    await client.del(KEY);
    return { prices: await visit(servers, 8) };
  },
  // 원격에서 지워지기 직전의 값을 로컬에 넣는다.
  async overlap() {
    await reset();
    const db = newDb();
    const [first, late] = [await bothServer(db), await bothServer(db, { ttl: 1_500 })];
    await first.find(42);
    await db.save(42, { name: '운동화', price: 12_000 });
    await client.pExpire(KEY, 600);
    const left = await waitUntil(async () => { const ms = await client.pTTL(KEY); return ms < 200 && { ms }; }, '만료 직전');
    if (left.ms <= 0) throw new Error('만료 직전을 놓쳤다');
    const taken = (await late.find(42)).price;
    await waitUntil(async () => (await client.dbSize()) === 0, '원격에서 지워짐');
    const afterRemote = (await late.find(42)).price;
    await waitUntil(() => !late.local.has(KEY), '로컬에서 만료');
    return { taken, afterRemote, afterLocal: (await late.find(42)).price };
  },
  async redeploy() {
    await reset();
    const db = newDb();
    const count = async (servers) => { const before = db.reads; await visit(servers, 8); return db.reads - before; };
    const local = [await count(await openServers('local', 4, db)), await count(await openServers('local', 4, db))];
    const remote = [await count(await openServers('remote', 4, db)), await count(await openServers('remote', 4, db))];
    return { local, remote };
  },
  // 원고의 두 조각: 꺼낸 객체를 고치면 캐시 안의 값도 바뀐다.
  async mutate() {
    await reset();
    const { find } = await bothServer(newDb());
    await find(42);
    await book.evaluate('꺼낸 객체를 고치는 실수', { findProduct: find });
    const broken = (await find(42)).price;
    const fresh = await bothServer(newDb());
    const { shown } = await book.evaluate('새 객체를 만들어 고치기', { findProduct: fresh.find }, ['shown']);
    const twice = [await client.get(KEY), await client.get(KEY)].map((text) => JSON.parse(text));
    twice[0].price -= 1_000;
    return { broken, shown: shown.price, kept: (await fresh.find(42)).price, remoteKept: twice[1].price };
  },
  // 원고의 설정으로 만든 로컬 캐시: 개수 한도와 만료.
  async limits() {
    const { local } = await book.evaluate('크기와 만료를 정한 로컬 캐시', { LRUCache }, ['local']);
    range(10_001).forEach((i) => local.set(`product:${i}`, i));
    return { size: local.size, first: local.has('product:0'), ttl: local.ttl };
  },
  // DB에서 읽은 때, 원격에서 꺼낸 때, 로컬에서 꺼낸 때에 돌려준 모양.
  async shapes() {
    await reset();
    const db = createFakeDb({ 42: { name: '운동화', price: 10_000, saleEndsAt: new Date(0), note: undefined } });
    const [first, second] = [await bothServer(db), await bothServer(db)];
    const shapeOf = (product) => Object.entries(product).map(([field, value]) => [field, value instanceof Date ? 'Date' : typeof value]);
    return { shapes: [await first.find(42), await second.find(42), await first.find(42)].map(shapeOf), reads: db.reads };
  },
  // 가격을 바꾸고 원격을 지운 바로 뒤: 원격은 비어 있고 로컬은 옛 값이다.
  async emptyRemote() {
    await reset();
    const db = newDb();
    const { find } = await bothServer(db);
    await find(42);
    await db.save(42, { name: '운동화', price: 12_000 });
    await client.del(KEY);
    return { remote: await client.get(KEY), ttl: await client.ttl(KEY), shown: (await find(42)).price };
  },
  // 진단에 적은 대로 얼려서 넣으면 고치는 줄에서 오류가 난다.
  async freeze() {
    await reset();
    const local = new LRUCache({ max: 10 });
    const frozen = { get: (key) => local.get(key), set: (key, product) => local.set(key, Object.freeze(product)) };
    const { findProduct } = await book.evaluate('로컬 → 원격 → DB 순서로 찾기', { client, local: frozen, loadFromDb: newDb().find }, ['findProduct']);
    // 원고가 말한 대로 ES 모듈과 같은 엄격 모드에서 실행한다.
    return evaluate(`'use strict';\n${book.codeOf('꺼낸 객체를 고치는 실수')}`, { findProduct }).then(() => null, (error) => error.name);
  },
  // 가짜 시계로 조회를 무작위로 보낸다. pick은 앱 서버를 고르는 방법이다.
  async rates(servers, perTtl, pick) {
    const [ttl, visits, random] = [10_000, 200_000, seeded(42)];
    const clock = { at: 1, now: () => clock.at };
    const caches = range(Number(servers)).map(() => new LRUCache({ max: 10, ttl, ttlResolution: 0, perf: clock }));
    const reused = new Map();
    let [hits, stored, unused] = [0, 0, 0];
    for (const i of range(visits)) {
      clock.at += -Math.log(1 - random()) * (ttl / Number(perTtl));
      const at = pick === 'turn' ? i % caches.length : Math.floor(random() * caches.length);
      if (caches[at].get(KEY)) { hits += 1; reused.set(at, true); continue; }
      if (reused.get(at) === false) unused += 1;
      reused.set(at, false);
      stored += 1;
      caches[at].set(KEY, true);
    }
    return { rate: hits / visits, unused: unused / stored };
  },
  async missing() {
    await reset();
    const db = newDb();
    const { find } = await bothServer(db);
    return { found: await find(1), keys: await client.dbSize() };
  },
};
const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
