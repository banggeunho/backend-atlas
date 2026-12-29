// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 앱 서버는 저마다 연결과 메모리를 따로 가진 객체다.
import { randomUUID } from 'node:crypto';
import { LRUCache } from 'lru-cache';
import { connect, infoOf, openBridge, outcome, report, sleep, waitUntil } from '../redis-common/client.mjs';
import { createFakeDb } from '../redis-common/fake-db.mjs';
import { evaluate, openChapter } from '../redis-common/manuscript.mjs';
import { createShuffle } from '../redis-common/shuffle.mjs';

const KEY = 'list:home';
const LOCK = `lock:${KEY}`;
const HOUR = 3_600_000;
const book = openChapter('redis/11-stampede');
const before = openChapter('redis/09-stale-values');
const direct = await connect();
await direct.flushAll();

const UNLOCK = book.codeOf('내 락일 때만 지우기(UNLOCK)');
const { ttl } = await book.evaluate('만료 시간에 무작위 값을 더하기', {}, ['ttl']);
const onceOf = async () => (await book.evaluate('진행 중인 만들기를 함께 기다리기', {}, ['once'])).once;

// 목록을 만드는 DB. 몇 번째로 만든 목록인지 값에 남긴다.
const openLists = () => {
  const source = createFakeDb();
  let made = 0;
  return Object.assign(source, { makeList: async (key) => { await source.find(key); made += 1; return { made }; } });
};
const TITLES = { lock: '락을 얻은 하나만 만들기', fill: '락을 얻은 뒤 다시 읽고 채우기', stale: '옛 목록으로 답하고 뒤에서 새로 만들기' };
const from = (source, start) => source.slice(source.indexOf(start));
// 원고의 코드로 앱 서버 하나를 만든다. change로 코드의 조건 하나를 바꾸고, wait로 기다리는 시간을 줄인다.
const lockReader = async (client, db, { wait = () => sleep(20), change, stale = false, oldRead = false } = {}) => {
  const written = [TITLES.lock, TITLES.fill, TITLES.stale].map(book.codeOf);
  const [lock, fill, first] = change ? written.map(change) : written;
  if (change && [lock, fill, first].every((source, i) => source === written[i])) throw new Error('바꿀 코드가 원고에 없음');
  const late = { error: null };
  const scope = { client, db, randomUUID, ttl, UNLOCK, sleep: wait, fill: (...args) => late.fill(...args) };
  if (!stale) {
    const { read, getList } = await evaluate(lock, scope, ['read', 'getList']);
    Object.assign(late, await evaluate(fill, { client, db, ttl, UNLOCK, read }, ['fill']));
    return { getList, late };
  }
  // oldRead는 read를 바꾸는 것을 잊은 코드다.
  const { read } = await evaluate(oldRead ? lock : book.codeOf('시각이 지난 값은 없는 것으로 읽기'), scope, ['read']);
  const makeFirst = (await evaluate(from(lock, 'async function getList'), { ...scope, read }, ['getList'])).getList;
  const app = await evaluate(first, { ...scope, once: await onceOf(), makeFirst, logError: (error) => { late.error = error.message; } }, ['getList', 'put']);
  Object.assign(late, await evaluate(from(fill, 'async function fill'), { client, db, UNLOCK, read, put: app.put }, ['fill']));
  return { getList: app.getList, late };
};

const plainReader = (client, db) => ({
  getList: async (key) => {
    const saved = JSON.parse(await client.get(key));
    if (saved) return saved;
    const list = await db.makeList(key);
    await client.set(key, JSON.stringify(list), { EX: ttl() });
    return list;
  },
});
const READERS = {
  none: plainReader,
  local: async (client, db) => {
    const [once, plain] = [await onceOf(), plainReader(client, db)];
    return { getList: (key) => once(key, () => plain.getList(key)) };
  },
  // 원고대로 한 서버 안의 합치기와 겹쳐 쓴다.
  lock: async (client, db, options) => {
    const [once, reader] = [await onceOf(), await lockReader(client, db, options)];
    return { getList: (key) => once(key, () => reader.getList(key)) };
  },
  // 옛 값은 먼저 주지만 하나로 합치지 않는다.
  staleOnly: (client, db) => ({
    getList: async (key) => {
      const saved = JSON.parse(await client.get(key));
      if (saved.renewAt <= Date.now()) db.makeList(key).then((list) => client.set(key, JSON.stringify({ list, renewAt: Date.now() + HOUR }), { EX: 7200 }));
      return saved.list;
    },
  }),
  staleLock: (client, db) => lockReader(client, db, { stale: true }),
};
const putOld = () => direct.set(KEY, JSON.stringify({ list: { made: 0 }, renewAt: Date.now() - 1 }), { EX: 3600 });
const settledCount = (promises) => { const seen = { count: 0 }; promises.forEach((promise) => promise.then(() => { seen.count += 1; }, () => {})); return seen; };
const swap = (old, next) => (source) => source.replace(old, next);
const PLAIN_DEL = (source) => source.replace(/await client\.eval\(UNLOCK, [\s\S]*?\.catch\(\(\) => \{\}\);/, 'await client.del(`lock:${key}`);');
const SKIP_REREAD = swap('    if (saved) return saved;\n\n    const text', '    const text');

const SCENES = {
  // 앱 서버 네 대에 요청 100개. 만들기를 모두 세워 두고, 그때까지의 DB 조회와 답한 요청을 센다.
  async crowd(name) {
    const db = openLists();
    if (name.startsWith('stale')) await putOld();
    const servers = [];
    for (let i = 0; i < 4; i += 1) servers.push(await READERS[name](await connect(), db));
    const holds = Array.from({ length: 200 }, () => db.holdNext('beforeRead'));
    const asked = Array.from({ length: 100 }, (_, i) => servers[i % 4].getList(KEY));
    const seen = settledCount(asked);
    await holds[0].reached;
    // 더 늘지 않는 것을 보려고 기다린다.
    await sleep(500);
    const result = { db: db.reads, waited: 100 - seen.count };
    holds.forEach((hold) => hold.release());
    const answers = await Promise.all(asked);
    await waitUntil(async () => { const left = JSON.parse(await direct.get(KEY)); return (left?.list ?? left)?.made; }, '채움');
    return { ...result, final: db.reads, answers: [...new Set(answers.map(({ made }) => made))].length, lock: await direct.exists(LOCK) };
  },

  // B가 “없음”을 본 뒤 A가 채우고 락을 지운다. B는 그 뒤에 락을 얻는다.
  async reread(keep) {
    const db = openLists();
    const change = keep === 'true' ? undefined : SKIP_REREAD;
    const [first, second] = [await connect(), await connect()];
    const late = Promise.withResolvers();
    const missed = Promise.withResolvers();
    const slow = { get: (key) => second.get(key), eval: (...args) => second.eval(...args), set: async (key, ...args) => {
      if (key === LOCK) { missed.resolve(); await late.promise; }
      return second.set(key, ...args);
    } };
    const a = await lockReader(first, db, { change });
    const b = await lockReader(slow, db, { change });
    const asked = b.getList(KEY);
    await missed.promise;
    await a.getList(KEY);
    late.resolve();
    return { made: (await asked).made, db: db.reads, lock: await direct.exists(LOCK) };
  },

  // 락이 만들기보다 먼저 만료된다. A가 늦게 끝나도 B의 락은 지우지 않는다.
  async shortLock(unlock) {
    const db = openLists();
    const short = swap('PX: 10_000', 'PX: 200');
    const change = unlock === 'del' ? (source) => PLAIN_DEL(short(source)) : short;
    const [a, b] = [await lockReader(await connect(), db, { change }), await lockReader(await connect(), db, { change: swap('PX: 10_000', 'PX: 5_000') })];
    const [holdA, holdB] = [db.holdNext('beforeRead'), db.holdNext('beforeRead')];
    const askedA = a.getList(KEY);
    await holdA.reached;
    const askedB = b.getList(KEY);
    await holdB.reached;
    holdA.release();
    await askedA;
    const lockOfB = await direct.exists(LOCK);
    holdB.release();
    return { db: db.reads, made: (await askedB).made, lockOfB, lock: await direct.exists(LOCK) };
  },

  // 만들던 앱 서버가 꺼진다. 락은 만료까지 남고, 그 뒤 B가 만든다.
  async makerDies() {
    const db = openLists();
    const bridge = await openBridge();
    const change = swap('PX: 10_000', 'PX: 1_000');
    const a = await lockReader(await connect({ url: bridge.url }), db, { change });
    const b = await lockReader(await connect(), db, { change, wait: () => sleep(50) });
    const hold = db.holdNext('beforeRead');
    outcome(a.getList(KEY));
    await hold.reached;
    bridge.refuse();
    const left = await direct.pTTL(LOCK);
    const asked = b.getList(KEY);
    await sleep(200);
    const whileLocked = db.reads;
    return { left: left > 0, whileLocked, made: (await asked).made, db: db.reads };
  },

  // 락이 끝까지 풀리지 않으면 정한 만큼만 기다리고 실패한다. 기다린 시간은 원고의 값으로 센다.
  async givesUp() {
    const waits = [];
    await direct.set(LOCK, 'other', { PX: 10_000 });
    const reader = await lockReader(await connect(), openLists(), { wait: async (ms) => { waits.push(ms); } });
    const { message } = await outcome(reader.getList(KEY));
    return { message, waited: waits.reduce((sum, ms) => sum + ms, 0), lock: await direct.get(LOCK) };
  },

  // 락이 풀리지 않는 동안 요청 100개가 끝까지 기다리며 보내는 명령의 수
  async pollCost(kind) {
    await direct.set(LOCK, 'other', { PX: 60_000 });
    const servers = [];
    for (let i = 0; i < 4; i += 1) servers.push(await (kind === 'once' ? READERS.lock : lockReader)(await connect(), openLists(), { wait: async () => {} }));
    const calls = async () => { const stats = await infoOf(direct, 'commandstats'); return ['get', 'set'].map((name) => Number(stats[`cmdstat_${name}`]?.match(/calls=(\d+)/)[1] ?? 0)); };
    const start = await calls();
    await Promise.all(Array.from({ length: 100 }, (_, i) => outcome(servers[i % 4].getList(KEY))));
    return (await calls()).map((count, i) => count - start[i]);
  },

  // read를 바꾸지 않으면 옛 목록을 이미 채워진 것으로 보아 새로 만들지 않는다.
  async forgottenRead() {
    const db = openLists();
    await putOld();
    const reader = await lockReader(await connect(), db, { stale: true, oldRead: true });
    for (let i = 0; i < 3; i += 1) { await reader.getList(KEY); await sleep(100); }
    return { reads: db.reads, made: (await reader.getList(KEY)).made };
  },

  // 뒤에서 만드는 도중에 키가 지워지면, 다음 요청은 만들기를 기다려 새 목록을 받는다.
  async goneWhileRenewing() {
    const db = openLists();
    await putOld();
    const reader = await READERS.staleLock(await connect(), db);
    const hold = db.holdNext('beforeRead');
    await reader.getList(KEY);
    await hold.reached;
    await direct.del(KEY);
    const asked = reader.getList(KEY);
    await sleep(50);
    hold.release();
    return { got: (await asked)?.made, db: db.reads };
  },

  async makingFails() {
    const db = openLists();
    const make = db.makeList;
    const reader = await lockReader(await connect(), db);
    db.makeList = async () => { throw new Error('DB 오류'); };
    const { message } = await outcome(reader.getList(KEY));
    const lock = await direct.exists(LOCK);
    db.makeList = make;
    return { message, lock, made: (await reader.getList(KEY)).made };
  },

  async once() {
    const once = await onceOf();
    let calls = 0;
    const hold = Promise.withResolvers();
    const make = async () => { calls += 1; await hold.promise; return calls; };
    const together = [once('k', make), once('k', make), once('other', make)];
    hold.resolve();
    await Promise.all(together);
    const during = calls;
    await once('k', make);
    const failing = [1, 2].map(() => outcome(once('bad', async () => { calls += 1; throw new Error('실패'); })));
    const failed = (await Promise.all(failing)).map(({ message }) => message);
    return { during, after: calls - during - 1, failed, retry: await once('bad', async () => 'ok') };
  },

  // 옛 값의 수명: 새로 만든 뒤의 두 시간과, 키가 없을 때의 첫 조회
  async staleLife() {
    const db = openLists();
    const reader = await READERS.staleLock(await connect(), db);
    const first = await reader.getList(KEY);
    const { renewAt } = JSON.parse(await direct.get(KEY));
    const life = { renewIn: Math.round((renewAt - Date.now()) / 60_000), ttl: Math.round(await direct.ttl(KEY) / 60) };
    await reader.getList(KEY);
    const fresh = db.reads;
    await putOld();
    const old = await reader.getList(KEY);
    await waitUntil(async () => JSON.parse(await direct.get(KEY)).list.made === 2, '뒤에서 새로 만듦');
    return { ...life, first: first.made, fresh, old: old.made, next: (await reader.getList(KEY)).made, error: reader.late.error ?? null };
  },

  // 함께 채운 상품 1,000개가 1초에 가장 많이 몰리는 수
  async spread(kind) {
    const fixed = ttl();
    const choose = { same: () => 3600, spread: ttl, constant: () => fixed }[kind];
    const start = Math.floor(Date.now() / 1000);
    const ids = Array.from({ length: 1000 }, (_, i) => `product:${i + 1}`);
    await Promise.all(ids.map((id) => direct.set(id, 'x', { expiration: { type: 'EXAT', value: start + choose() } })));
    const times = await Promise.all(ids.map((id) => direct.expireTime(id)));
    const counts = Map.groupBy(times, (time) => time);
    const range = [Math.min(...times) - start, Math.max(...times) - start];
    return { most: Math.max(...[...counts.values()].map((list) => list.length)), range };
  },

  // 진단에 쓰는 두 값: 한 키의 스탬피드와 많은 키의 동시 만료, 평소
  async signals() {
    const read = async () => { const stats = await infoOf(direct, 'stats'); return { misses: Number(stats.keyspace_misses), expired: Number(stats.expired_keys) }; };
    const during = async (work) => { const start = await read(); await work(); const end = await read(); return { misses: end.misses - start.misses, expired: end.expired - start.expired }; };
    const hundred = Array.from({ length: 100 }, (_, i) => `product:${i + 1}`);
    const gone = () => waitUntil(async () => await direct.dbSize() === 0, '만료');
    await direct.set(KEY, 'x');
    const usual = await during(() => Promise.all(hundred.map(() => direct.get(KEY))));
    await direct.del(KEY);
    const oneKey = await during(async () => { await direct.set(KEY, 'x', { PX: 50 }); await gone(); await Promise.all(hundred.map(() => direct.get(KEY))); });
    const manyKeys = await during(async () => { await Promise.all(hundred.map((id) => direct.set(id, 'x', { PX: 50 }))); await gone(); await Promise.all(hundred.map((id) => direct.get(id))); });
    return { usual, oneKey, manyKeys };
  },

  async fetchMethod() {
    let calls = 0;
    const open = () => new LRUCache({ max: 10, fetchMethod: async () => { calls += 1; await sleep(20); return 'list'; } });
    const [one, two] = [open(), open()];
    await Promise.all(Array.from({ length: 100 }, () => one.fetch(KEY)));
    const same = calls;
    await two.fetch(KEY);
    return { same, both: calls };
  },

  // 확률로 미리 만들기. 초당 300번 읽는 키에서 만들기가 겹친 회차를 센다.
  async early() {
    const [cost, beta, rate] = [2, 1, 300];
    const starts = (left) => -cost * beta * Math.log(Math.random()) >= left;
    const share = (left) => { let hit = 0; for (let i = 0; i < 200_000; i += 1) hit += Number(starts(left)); return Math.round(hit / 2000 * 10) / 10; };
    let overlapped = 0;
    for (let round = 0; round < 200; round += 1) {
      let [begun, until] = [0, Infinity];
      for (let now = -60; now < Math.min(until, 0); now += 1 / rate) if (starts(-now)) { begun += 1; until = Math.min(until, now + cost); }
      overlapped += Number(begun > 1);
    }
    return { ten: share(10), six: share(6), two: share(2), zero: share(0), overlapped };
  },

  // 요청 넷을 앱 서버 두 대에서 명령 하나씩 무작위로 섞는다. 만든 횟수를 회차마다 센다.
  async shuffle(name, rounds, seed) {
    const { turn, openLane, run } = createShuffle(Number(seed));
    const made = { rounds: 0, once: 0, more: 0, lock: 0 };
    let count = 0;
    const db = { makeList: async () => { await turn(); count += 1; await turn(); return { made: count }; } };
    const change = name === 'skip' ? SKIP_REREAD : undefined;
    const servers = [];
    for (let i = 0; i < 2; i += 1) servers.push(await lockReader(await connect({ url: (await openLane()).url }), db, { wait: turn, change, stale: name === 'stale' }));
    for (let round = 1; round <= Number(rounds); round += 1) {
      const key = `list:${seed}:${round}`;
      count = 0;
      if (name === 'stale') await direct.set(key, JSON.stringify({ list: { made: 0 }, renewAt: Date.now() - 1 }), { EX: 60 });
      const reads = [0, 1, 0, 1].map((i) => async () => { await turn(); await servers[i].getList(key); });
      const wait = async () => { while (count === 0 || await direct.exists(`lock:${key}`)) await turn(); };
      await run(name === 'stale' ? [...reads, wait] : reads);
      await waitUntil(async () => !await direct.exists(`lock:${key}`), '락이 지워짐');
      made.rounds += 1;
      made.once += Number(count === 1);
      made.more += Number(count > 1);
    }
    return made;
  },

  // 9장의 표식으로 늦은 채우기와 몰림을 함께 막는다. 못 얻은 조회는 기다렸다 다시 읽는다.
  async merged(rounds, seed) {
    const { turn, openLane, run } = createShuffle(Number(seed));
    const FILL = before.codeOf('내 표식일 때만 값으로 바꾸기');
    const table = new Map();
    let reads = 0;
    const find = async (id) => { await turn(); reads += 1; const row = table.get(id); await turn(); return row; };
    const reader = (client) => async (id) => {
      const key = `product:${id}`;
      for (;;) {
        const saved = await client.get(key);
        if (saved?.startsWith('{')) return JSON.parse(saved);
        const mark = `fill:${randomUUID()}`;
        if (await client.set(key, mark, { condition: 'NX', EX: 10 })) {
          const row = await find(id);
          await client.eval(FILL, { keys: [key], arguments: [mark, JSON.stringify(row), '50'] });
          return row;
        }
        await turn();
      }
    };
    const servers = [reader(await connect({ url: (await openLane()).url })), reader(await connect({ url: (await openLane()).url }))];
    const seen = { stale: 0, most: 0, filled: 0, quietMost: 0 };
    for (let round = 1; round <= Number(rounds); round += 1) {
      const id = `${seed}-${round}`;
      const quiet = round % 2 === 0;
      table.set(id, { price: 12_000 });
      reads = 0;
      const change = async () => { await turn(); table.set(id, { price: 10_000 }); await turn(); await direct.del(`product:${id}`); };
      await run([...[0, 1, 0, 1].map((i) => async () => { await turn(); await servers[i](id); }), ...(quiet ? [] : [change])]);
      const left = await direct.get(`product:${id}`);
      const price = left?.startsWith('{') ? JSON.parse(left).price : null;
      seen.stale += Number(price !== null && price !== table.get(id).price);
      seen.filled += Number(price !== null);
      seen[quiet ? 'quietMost' : 'most'] = Math.max(seen[quiet ? 'quietMost' : 'most'], reads);
    }
    return seen;
  },
};

const [name, ...args] = process.argv.slice(2);
report(await SCENES[name](...args));
process.exit(0);
