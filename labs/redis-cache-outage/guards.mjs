// 없는 값, 네 단계, 다시 채우기를 원고의 코드로 돌린다.
import { connect, createClient, host, infoOf, outcome, report, sleep, urlOf, waitUntil } from '../redis-common/client.mjs';
import { createFakeDb } from '../redis-common/fake-db.mjs';
import { evaluate, openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/12-cache-outage');
const direct = await connect();
await direct.flushAll();
const rows = (count, from = 1) => Object.fromEntries(Array.from({ length: count }, (_, i) => [from + i, { id: from + i, price: 12_000 }]));
const mapAll = (count, work) => Promise.all(Array.from({ length: count }, (_, i) => work(i)));

const readerOf = (client, db) => book.evaluate('“없음”도 짧게 저장하기', { client, db }, ['findProduct', 'fill', 'NONE', 'ttl']);
const plainReader = (client, db) => ({
  findProduct: async (id) => {
    const saved = await client.get(`product:${id}`);
    if (saved) return JSON.parse(saved);
    const row = await db.find(id);
    if (row) await client.set(`product:${id}`, JSON.stringify(row), { EX: 600 });
    return row;
  },
});

// 원고의 설정으로 연결을 만든다. connect()를 기다리지 않는다.
const openTeamClient = async () => {
  const errors = [];
  const { client } = await book.evaluate('응답까지 0.1초만 기다리는 연결', { createClient, url: urlOf(), logError: (error) => errors.push(error.message) }, ['client']);
  client.connect().catch(() => {});
  return client;
};

// 개수와 시간에 상한을 둔 로컬 캐시
const openLast = (clock, { max = 1000, ttl = 600_000 } = {}) => {
  const saved = new Map();
  return {
    set: (id, row) => { saved.delete(id); saved.set(id, { row, until: clock.now() + ttl }); if (saved.size > max) saved.delete(saved.keys().next().value); },
    get: (id) => { const found = saved.get(id); return found && clock.now() < found.until ? found.row : undefined; },
    delete: (id) => saved.delete(id),
    clear: () => saved.clear(),
  };
};
// 앱 서버 하나. clock으로 시간을 흘리고, cap이 false면 DB 한도를 뺀다.
const openApp = async (client, db, { cap = true, clock = Date } = {}) => {
  const last = openLast(clock);
  const keep = (id, row) => { if (row) last.set(id, row); else last.delete(id); return row; };
  const { once } = await openChapter('redis/11-stampede').evaluate('진행 중인 만들기를 함께 기다리기', {}, ['once']);
  const { fill, NONE } = await readerOf(client, db);
  const { askCache } = await book.evaluate('계속 실패하면 잠시 묻지 않기', { Date: clock }, ['askCache']);
  const { limited } = await book.evaluate('DB로 가는 동시 조회 수 제한하기', {}, ['limited']);
  const scope = { client, db, last, keep, once, fill, NONE, askCache, limited: cap ? limited : (work) => work() };
  return { ...await book.evaluate('네 단계를 이은 조회', scope, ['findProduct', 'load']), askCache, limited, last };
};
const holdAll = (db, count) => Array.from({ length: count }, () => db.holdNext('beforeRead'));
const settled = (promises) => promises.map((promise) => { const seen = { state: 'waiting' }; seen.done = outcome(promise).then((result) => Object.assign(seen, { state: result.ok ? 'ok' : 'failed', value: result.value, message: result.message })); return seen; });
const countOf = (list, state) => list.filter((seen) => seen.state === state).length;

const SCENES = {
  async missing(kind, saved) {
    const db = createFakeDb();
    const { findProduct } = saved === 'yes' ? await readerOf(direct, db) : plainReader(direct, db);
    if (kind === 'same') for (let i = 0; i < 100; i += 1) await findProduct(99_999_999);
    else await mapAll(1000, (i) => findProduct(90_000_000 + i));
    return { reads: db.reads, keys: await direct.dbSize() };
  },

  // “없음”이 남은 채 등록한다. 지울 때와 지우지 않을 때, 늦게 채울 때를 본다.
  async register(kind) {
    const db = createFakeDb();
    const reader = await readerOf(direct, db);
    const { addProduct } = await book.evaluate('등록할 때도 캐시를 지우기', { client: direct, db }, ['addProduct']);
    if (kind === 'late') {
      const hold = db.holdNext('afterRead');
      const asked = reader.findProduct(42);
      await hold.reached;
      await addProduct({ id: 42, price: 12_000 });
      hold.release();
      await asked;
    } else {
      await reader.findProduct(42);
      const row = { id: 42, price: 12_000 };
      await (kind === 'left' ? db.save(42, row) : addProduct(row));
    }
    const ttl = await direct.ttl('product:42');
    return { seen: await reader.findProduct(42), ttl };
  },

  // “없음”을 9장의 표식으로 채운다. 등록이 표식을 지우면 늦은 “없음”은 거절된다.
  async leased() {
    const FILL = openChapter('redis/09-stale-values').codeOf('내 표식일 때만 값으로 바꾸기');
    const put = (mark) => direct.eval(FILL, { keys: ['product:42'], arguments: [mark, 'none', '30'] });
    await direct.set('product:42', 'fill:a', { condition: 'NX', EX: 10 });
    await direct.del('product:42');
    const late = await put('fill:a');
    const left = await direct.exists('product:42');
    await direct.set('product:42', 'fill:b', { condition: 'NX', EX: 10 });
    return { late, left, onTime: await put('fill:b'), value: await direct.get('product:42') };
  },

  // maxmemory에 닿은 뒤 “없음”이 들어오면 상품이 밀려나는지 본다.
  async crowdedOut() {
    const products = 2000;
    await mapAll(products, (i) => direct.set(`product:${i + 1}`, 'x'.repeat(2000), { EX: 600 }));
    const before = await direct.dbSize();
    // 상품을 담고 2MB만 남긴다.
    const { used_memory: used } = await infoOf(direct, 'memory');
    await direct.configSet({ 'maxmemory-policy': 'allkeys-lru', maxmemory: String(Number(used) + 2 * 1024 ** 2) });
    const { fill } = await readerOf(direct, createFakeDb());
    for (let i = 0; i < 100; i += 1) await mapAll(1000, (j) => fill(90_000_000 + i * 1000 + j, null));
    const left = (await mapAll(products, (i) => direct.exists(`product:${i + 1}`))).reduce((sum, one) => sum + one, 0);
    await direct.configSet({ 'maxmemory-policy': 'noeviction', maxmemory: '128mb' });
    return { before, left };
  },

  async shape() {
    const { looksRight } = await book.evaluate('있을 수 없는 번호를 먼저 거르기', {}, ['looksRight']);
    return ['1', '42', '9999999999', '0', '-1', '042', 'abc', '4.2', '', '12345678901', '42\n'].map((id) => [id, looksRight(id)]);
  },

  // 서로 다른 상품 100개를 함께 조회한다. how는 캐시 서버를 멈추거나 끄는 방법이다.
  async storm(how, cap, warm) {
    const db = createFakeDb(rows(100));
    const client = await openTeamClient();
    await waitUntil(() => client.isReady, '붙음');
    const app = await openApp(client, db, { cap: cap === 'yes' });
    if (warm === 'yes') for (let i = 1; i <= 100; i += 1) await app.findProduct(i);
    const start = db.reads;
    await host(how);
    if (how === 'kill') await waitUntil(() => !client.isReady, '끊김');
    const holds = holdAll(db, 100);
    const seen = settled(Array.from({ length: 100 }, (_, i) => app.findProduct(i + 1)));
    await waitUntil(() => db.reads - start >= 15, 'DB 조회');
    // 더 늘지 않는 것을 보려고 기다린다.
    await sleep(500);
    const during = { db: db.reads - start, ok: countOf(seen, 'ok'), failed: countOf(seen, 'failed'), messages: [...new Set(seen.map(({ message }) => message).filter(Boolean))] };
    holds.forEach((hold) => hold.release());
    await Promise.all(seen.map(({ done }) => done));
    const after = { ok: countOf(seen, 'ok'), failed: countOf(seen, 'failed') };
    await host(how === 'pause' ? 'resume' : 'start');
    return { during, after };
  },

  // 옛 값을 기억한 뒤 캐시가 답하지 않고 DB의 자리도 없다. kind는 그사이 생긴 일이다.
  async oldValue(kind) {
    const clock = { at: 1_000_000, now() { return this.at; } };
    const db = createFakeDb(rows(1));
    let broken = false;
    const client = { get: async (key) => { if (broken) throw new Error('멈춤'); return direct.get(key); }, set: (...args) => direct.set(...args) };
    const app = await openApp(client, db, { clock });
    await app.findProduct(1);
    if (kind === 'deleted') { await direct.set('product:1', (await readerOf(direct, db)).NONE); await app.findProduct(1); }
    if (kind === 'expired') clock.at += 600_000;
    broken = true;
    const holds = Array.from({ length: 15 }, () => Promise.withResolvers());
    const full = holds.map((hold) => app.limited(() => hold.promise));
    const { ok, value } = await outcome(app.findProduct(1));
    holds.forEach((hold) => hold.resolve());
    await Promise.all(full);
    return ok ? value : '오류';
  },

  // 다섯 번 실패해 막은 뒤, 그 전에 보낸 요청이 늦게 성공한다.
  async lateSuccess() {
    const { askCache } = await openApp(direct, createFakeDb(), { clock: { now: () => 1_000_000 } });
    const slow = Promise.withResolvers();
    const early = askCache(() => slow.promise);
    for (let i = 0; i < 5; i += 1) await outcome(askCache(async () => { throw new Error('멈춤'); }));
    // 5초에 하나인 시험도 이미 나갔다.
    slow.resolve('ok');
    let asked = 0;
    const seen = { early: await early };
    await outcome(askCache(async () => { asked += 1; }));
    return { ...seen, asked };
  },

  // 막은 뒤 5초가 다 됐을 때, 그 전에 보낸 요청이 늦게 실패한다. 시험은 미뤄지지 않는다.
  async lateFailure() {
    const clock = { at: 1_000_000, now() { return this.at; } };
    const { askCache } = await openApp(direct, createFakeDb(), { clock });
    const slow = Promise.withResolvers();
    const early = outcome(askCache(() => slow.promise));
    for (let i = 0; i < 5; i += 1) await outcome(askCache(async () => { throw new Error('멈춤'); }));
    clock.at += 5_000;
    slow.reject(new Error('늦은 실패'));
    await early;
    let asked = 0;
    await outcome(askCache(async () => { asked += 1; }));
    return { asked };
  },

  // 다섯 번 실패하면 묻지 않고, 5초 뒤 하나만 묻고, 성공하면 모두 묻는다.
  async breaker() {
    const clock = { at: 1_000_000, now() { return this.at; } };
    const { askCache } = await openApp(direct, createFakeDb(), { clock });
    let [asked, broken] = [0, true];
    const ask = async () => { asked += 1; if (broken) throw new Error('멈춤'); return 'ok'; };
    const burst = async (count) => { const start = asked; const seen = await mapAll(count, () => outcome(askCache(ask))); return { asked: asked - start, ok: seen.filter(({ ok }) => ok).length }; };
    const one = async (count) => { const start = asked; for (let i = 0; i < count; i += 1) await outcome(askCache(ask)); return asked - start; };
    const four = await one(4);
    const next = await one(10);
    clock.at += 4_999;
    const early = await burst(100);
    clock.at += 1;
    const trial = await burst(100);
    const after = await burst(100);
    clock.at += 5_000;
    broken = false;
    const back = await burst(100);
    return { four, next, early, trial, after, back, open: await burst(100) };
  },

  // 조회 하나가 40ms 걸릴 때 한도 15개가 1초에 보내는 양. 느려지면 저절로 줄어든다.
  async throughput() {
    const { limited } = await openApp(direct, createFakeDb());
    const rateOf = (cost) => { const open = []; let done = 0; const start = () => { limited(() => new Promise((resolve) => open.push(resolve))).then(() => { done += 1; }, () => {}); };
      return (async () => { for (let at = 0; at < 1000; at += cost) { for (let i = 0; i < 100; i += 1) start(); open.splice(0).forEach((end) => end()); await sleep(0); } return done; })(); };
    return { usual: await rateOf(40), slow: await rateOf(80) };
  },

  // 꺼졌다 켜진 캐시는 비어 있다. 한도가 DB를 지키며 다시 채운다.
  async refill() {
    const db = createFakeDb(rows(100));
    const client = await openTeamClient();
    await waitUntil(() => client.isReady, '붙음');
    const app = await openApp(client, db);
    for (let i = 1; i <= 100; i += 1) await app.findProduct(i);
    app.last.clear();
    await host('kill');
    await host('start');
    await waitUntil(() => client.isReady, '다시 붙음', 20_000);
    const admin = await connect();
    const empty = await admin.dbSize();
    const waves = [];
    for (let wave = 0; wave < 7; wave += 1) {
      const start = db.reads;
      const holds = holdAll(db, 15);
      const seen = settled(Array.from({ length: 100 }, (_, i) => app.findProduct(i + 1)));
      await waitUntil(() => seen.every(({ state }) => state !== 'waiting') || db.reads - start + countOf(seen, 'failed') + countOf(seen, 'ok') === 100, '한 차례');
      holds.forEach((hold) => hold.release());
      await Promise.all(seen.map(({ done }) => done));
      await waitUntil(async () => await admin.dbSize() === Math.min(100, (wave + 1) * 15), '채움');
      waves.push(db.reads - start);
    }
    return { empty, waves };
  },
};

const [name, ...args] = process.argv.slice(2);
report(await SCENES[name](...args));
process.exit(0);
