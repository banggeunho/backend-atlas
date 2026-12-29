// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 앱 서버는 저마다 연결과 메모리를 따로 가진 객체다.
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { LRUCache } from 'lru-cache';
import { connect, createClient, infoOf, openBridge, outcome, report, sleep, urlOf, waitUntil } from '../redis-common/client.mjs';
import { createFakeDb } from '../redis-common/fake-db.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';
import { createShuffle } from '../redis-common/shuffle.mjs';

const KEY = 'product:42';
const [OLD, NEW] = [12_000, 10_000];
const book = openChapter('redis/10-local-invalidation');
const before = openChapter('redis/09-stale-values');
const FILL = before.codeOf('내 표식일 때만 값으로 바꾸기');
const direct = await connect();
await direct.flushAll();

// 로컬 캐시의 만료를 기다리지 않고 시계를 앞당긴다. lru-cache와 node-redis가 모두 이 시계를 본다.
const realNow = Date.now;
const forward = (ms) => { const at = Date.now; Date.now = () => at() + ms; };
class Cache extends LRUCache {
  constructor(options) { super({ ...options, ttlResolution: 0, perf: { now: () => Date.now() } }); }
}

const openShop = () => {
  const db = createFakeDb({ 42: { name: '운동화', price: OLD } });
  return Object.assign(db, { updatePrice: (id, price) => db.save(id, { name: '운동화', price }) });
};
const priceIn = async (reader) => (await reader.findProduct(42)).price;
const within = (promise, ms = 400) => Promise.race([promise, sleep(ms, '기다림')]);
// 원격 캐시를 읽고 채우는 9장의 조회
const remoteReader = async (client, db) =>
  (await before.evaluate('표식을 남기고 조회하기', { client, db, FILL, randomUUID }, ['findProduct'])).findProduct;

const optionsOf = async (title) => (await book.evaluate(title, { createClient: (options) => options, url: urlOf() }, ['client'])).client;
const localRead = (readRemote) => book.evaluate('10초만 두는 로컬 캐시', { LRUCache: Cache, readRemote }, ['local', 'findProduct']);

// 방법마다 앱 서버 하나를 만든다. has는 로컬에 상품이 남았는지, change는 저장이다.
const MAKERS = {
  async ttl(db, url) {
    const client = await connect({ url });
    const app = await localRead(await remoteReader(client, db));
    return { ...app, clients: [client], has: () => app.local.has(KEY) };
  },
  async pubsub(db, url) {
    const app = await MAKERS.ttl(db, url);
    const sub = await connect({ url });
    const { changePrice } = await book.evaluate('지운 다음에 알리기', { local: app.local, sub, client: app.clients[0], db }, ['changePrice']);
    return { ...app, changePrice, clients: [...app.clients, sub] };
  },
  async flush(db, url) {
    const app = await MAKERS.pubsub(db, url);
    await book.evaluate('다시 붙으면 모두 비우기', { local: app.local, sub: app.clients[1], loading: new Map() });
    return app;
  },
  // 가져오는 중 표시까지 넣은 마지막 코드
  async marked(db, url, { keepLoading = false, subUrl = url, options = {} } = {}) {
    const [client, sub] = [await connect({ url }), await connect({ ...options, url: subUrl })];
    const local = new Cache({ max: 1000, ttl: 10_000 });
    const readRemote = await remoteReader(client, db);
    const app = await book.evaluate('가져오는 도중의 알림도 반영하기', { local, sub, readRemote }, ['findProduct', 'loading']);
    await book.evaluate('다시 붙으면 모두 비우기', { local, sub, loading: keepLoading ? new Map() : app.loading });
    return { ...app, local, clients: [client, sub], has: () => local.has(KEY) };
  },
  async tracking(db, url) {
    const client = await connect({ ...await optionsOf('client-side caching 켜기'), url });
    return { findProduct: await remoteReader(client, db), clients: [client], has: () => client.clientSideCache.size() > 0 };
  },
};
const publishAfter = (db) => async (id, price) => {
  await db.updatePrice(id, price);
  await direct.del(`product:${id}`);
  await direct.publish('invalidate', `product:${id}`);
};
const isReady = (app) => app.clients.every((client) => client.isReady);

const FAULTS = {
  none: async (_, __, change) => change(),
  cut: async (bridge, app, change) => {
    bridge.refuse();
    await waitUntil(() => app.clients.every((client) => !client.isReady), '끊김을 앎');
    await change();
    await bridge.accept();
    await waitUntil(() => isReady(app), '다시 붙음');
  },
  stall: async (bridge, _, change) => { bridge.holdReplies = true; await change(); },
};

const SCENES = {
  // 앱 서버 세 대가 옛 값을 읽어 둔 뒤, 첫째의 통신만 바꾸고 가격을 고친다.
  async method(name, fault) {
    const db = openShop();
    const bridges = [await openBridge(), await openBridge(), await openBridge()];
    const apps = await Promise.all(bridges.map(({ url }) => MAKERS[name](db, url)));
    for (const app of apps) await priceIn(app);
    // 첫 조회가 채운 것까지 반영된 값을 로컬에 둔다.
    for (const app of apps) await priceIn(app);
    const [held, others] = [apps.every((app) => app.has()), apps.slice(1)];
    await FAULTS[fault](bridges[0], apps[0], () => publishAfter(db)(42, NEW));
    if (name !== 'ttl') await waitUntil(() => others.every((app) => !app.has()), '나머지 앱 서버의 무효화');
    if (name !== 'ttl' && fault === 'none') await waitUntil(() => !apps[0].has(), '첫째의 무효화');
    const soon = await within(priceIn(apps[0]));
    const rest = await Promise.all(others.map(priceIn));
    forward(10_001);
    const later = await within(priceIn(apps[0]));
    Date.now = realNow;
    return { held, soon, rest, later };
  },

  // 알림을 먼저 보내면 원격의 옛 값을 다시 가져온다.
  async publishFirst() {
    const db = openShop();
    const app = await MAKERS.pubsub(db, urlOf());
    await priceIn(app);
    await db.updatePrice(42, NEW);
    await direct.publish('invalidate', KEY);
    await waitUntil(() => !app.has(), '알림을 받음');
    await priceIn(app);
    await direct.del(KEY);
    return { local: await priceIn(app), remote: await direct.exists(KEY) };
  },

  async writer() {
    const db = openShop();
    const app = await MAKERS.pubsub(db, urlOf());
    await priceIn(app);
    await app.changePrice(42, NEW);
    await waitUntil(() => !app.has(), '알림을 받음');
    return { price: await priceIn(app) };
  },

  // DB에서 옛 값을 읽은 조회가 멈춘 사이 저장과 알림이 끝난다.
  async inflight(name) {
    const db = openShop();
    const app = await MAKERS[name](db, urlOf());
    const seen = Promise.withResolvers();
    await app.clients[1].subscribe('invalidate', seen.resolve);
    const hold = db.holdNext('afterRead');
    const reading = app.findProduct(42);
    await hold.reached;
    await publishAfter(db)(42, NEW);
    await seen.promise;
    hold.release();
    const answered = (await reading).price;
    return { answered, kept: app.has(), next: await priceIn(app) };
  },

  // 구독이 끊긴 사이에 가격이 바뀐다. 표시까지 비우지 않으면 가져오던 옛 값이 저장된다.
  async inflightCut(kept) {
    const db = openShop();
    const bridge = await openBridge();
    const app = await MAKERS.marked(db, urlOf(), { keepLoading: kept === 'true', subUrl: bridge.url });
    const sub = app.clients[1];
    const hold = db.holdNext('afterRead');
    const reading = app.findProduct(42);
    await hold.reached;
    await FAULTS.cut(bridge, { clients: [sub] }, () => publishAfter(db)(42, NEW));
    hold.release();
    await reading;
    return { next: await priceIn(app) };
  },

  // 멈춘 구독 연결을 설정이 끊고, 다시 붙으면 로컬을 비운다.
  async stalledSub() {
    const { pingInterval, socket } = await optionsOf('멈춘 연결을 알아채는 설정');
    const db = openShop();
    const bridge = await openBridge();
    const app = await MAKERS.marked(db, urlOf(), { subUrl: bridge.url, options: { pingInterval, socket } });
    await priceIn(app);
    await priceIn(app);
    const errors = [];
    app.clients[1].on('error', (error) => errors.push(error.constructor.name));
    bridge.holdReplies = true;
    await publishAfter(db)(42, NEW);
    const during = await priceIn(app);
    await waitUntil(() => errors.length, '멈춤을 앎');
    bridge.holdReplies = false;
    await waitUntil(() => !app.has(), '다시 붙어 비움');
    return { during, error: errors[0], after: await priceIn(app) };
  },

  // 같은 읽기를 두 번 보내고, 캐시 서버가 실행한 횟수를 센다. 1이면 둘째는 로컬에서 나왔다.
  async cachedReads() {
    const client = await connect(await optionsOf('client-side caching 켜기'));
    await direct.set(KEY, 'x', { EX: 100 });
    await direct.hSet('cart:7', { a: '1' });
    const calls = async (name) => Number((await infoOf(direct, 'commandstats'))[`cmdstat_${name}`]?.match(/calls=(\d+)/)[1] ?? 0);
    const count = async (name, read) => { const start = await calls(name); await read(); await read(); return await calls(name) - start; };
    return {
      get: await count('get', () => client.get(KEY)),
      mget: await count('mget', () => client.mGet([KEY, 'none'])),
      hgetall: await count('hgetall', () => client.hGetAll('cart:7')),
      ttl: await count('ttl', () => client.ttl(KEY)),
      eval: await count('eval', () => client.eval('return 1', { keys: [KEY] })),
    };
  },

  async failedLoad() {
    const db = openShop();
    const app = await MAKERS.marked(db, urlOf());
    const find = db.find;
    db.find = async () => { throw new Error('DB 오류'); };
    const failed = await outcome(app.findProduct(42));
    const left = app.loading.size;
    db.find = find;
    await direct.del(KEY);
    const price = await priceIn(app);
    return { failed: failed.message, left, price, kept: app.has(), loading: app.loading.size };
  },

  // 만료 시각이 지난 뒤, 살아 있는 키가 많을 때와 없을 때
  async expiry(crowd) {
    const live = Number(crowd);
    const ADD = "for i = ARGV[1], ARGV[2] do redis.call('SET', 'live:' .. i, 1, 'EX', 3600) end";
    for (let from = 1; from <= live; from += 10_000) await direct.eval(ADD, { arguments: [String(from), String(from + 9_999)] });
    const client = await connect({ clientSideCache: { ttl: 0, maxEntries: 1000 } });
    await direct.set(KEY, '12000', { PX: 200 });
    await client.get(KEY);
    await sleep(300);
    if (!live) {
      await waitUntil(() => client.clientSideCache.size() === 0, '서버가 스스로 지우고 알림');
      return { notified: true };
    }
    const late = { local: await client.get(KEY), keys: await direct.dbSize() - live };
    const elsewhere = await direct.get(KEY);
    await waitUntil(() => client.clientSideCache.size() === 0, '읽은 뒤의 알림');
    return { ...late, elsewhere, after: await client.get(KEY) };
  },

  // 응답과 알림만 사라지는 연결. 설정 넷을 조용할 때와 바쁠 때로 견준다.
  async stalls() {
    const chosen = await optionsOf('멈춘 연결을 알아채는 설정');
    const { pingInterval, socket: { socketTimeout, reconnectStrategy } } = chosen;
    const noTtl = { clientSideCache: { ttl: 0, maxEntries: 1000 } };
    const settings = {
      default: noTtl,
      ping: { ...noTtl, pingInterval },
      timeout: { ...noTtl, pingInterval, socket: { socketTimeout } },
      reconnect: { ...noTtl, pingInterval, socket: { socketTimeout, reconnectStrategy } },
      ttl: { clientSideCache: { ttl: 3000, maxEntries: 1000 } },
    };
    const prepare = async (options) => {
      const bridge = await openBridge();
      const client = await connect({ ...options, url: bridge.url });
      const first = Number(await client.get(KEY));
      if (first !== OLD) throw new Error(`처음 값이 ${first}`);
      return { bridge, client };
    };
    const watch = async ({ bridge, client }, options, busy) => {
      const seen = { errors: [] };
      client.on('error', (error) => seen.errors.push(error.constructor.name));
      const chatter = busy && setInterval(() => outcome(client.sendCommand(['ECHO', 'x'])), 300);
      await sleep(socketTimeout * 2.5);
      const kept = await within(outcome(client.get(KEY)), 200);
      clearInterval(chatter);
      seen.price = kept.ok ? Number(kept.value) : kept.message ?? kept;
      seen.open = client.isOpen;
      if (busy && options.socket) {
        await waitUntil(() => client.clientSideCache.size() === 0 || seen.errors.length, '조용해진 뒤에 끊김');
        seen.whenQuiet = seen.errors[0];
      }
      bridge.holdReplies = false;
      if (options.socket?.reconnectStrategy) {
        bridge.cut();
        await waitUntil(() => client.isReady, '다시 붙음');
        seen.back = Number(await client.get(KEY));
      }
      client.destroy();
      return seen;
    };
    const runs = [];
    for (const [name, options] of Object.entries(settings)) for (const busy of [false, true]) runs.push([`${name}${busy ? 'Busy' : ''}`, options, busy]);
    await direct.set(KEY, String(OLD));
    // 모두 옛 값을 로컬에 둔 뒤 통신을 막고, 가격은 한 번만 바꾼다.
    const ready = await Promise.all(runs.map(([, options]) => prepare(options)));
    ready.forEach(({ bridge }) => { bridge.holdReplies = true; });
    await direct.set(KEY, String(NEW));
    const results = await Promise.all(runs.map(([, options, busy], i) => watch(ready[i], options, busy)));
    return Object.fromEntries(runs.map(([name], i) => [name, results[i]]));
  },

  // 서버가 기억하는 표의 한도를 넘기면 바뀌지 않은 키도 지우라고 알린다.
  async tableLimit() {
    const [, usual] = Object.entries(await direct.configGet('tracking-table-max-keys'))[0];
    await direct.configSet('tracking-table-max-keys', '10');
    const client = await connect(await optionsOf('client-side caching 켜기'));
    for (let id = 1; id <= 30; id += 1) await direct.set(`product:${id}`, 'x');
    for (let id = 1; id <= 30; id += 1) await client.get(`product:${id}`);
    await waitUntil(() => client.clientSideCache.size() <= 10, '바뀌지 않은 키의 무효화');
    const tracked = Number((await infoOf(direct, 'stats')).tracking_total_keys);
    await direct.configSet('tracking-table-max-keys', usual);
    return { usual: Number(usual), tracked };
  },

  async bypass() {
    const client = await connect(await optionsOf('client-side caching 켜기'));
    await direct.set(KEY, 'x');
    const calls = async () => Number((await infoOf(direct, 'commandstats')).cmdstat_get?.match(/calls=(\d+)/)[1] ?? 0);
    const count = async (read) => { const start = await calls(); for (let i = 0; i < 3; i += 1) await read(); return await calls() - start; };
    return { get: await count(() => client.get(KEY)), sendCommand: await count(() => client.sendCommand(['GET', KEY])) };
  },

  // 구독과 추적이 살아 있는 앱 서버의 수. 멈춘 연결도 그대로 세는지 본다.
  async counts() {
    const db = openShop();
    const bridges = [await openBridge(), await openBridge(), await openBridge()];
    const apps = await Promise.all(bridges.map(({ url }) => MAKERS.flush(db, url)));
    const tracked = await Promise.all(bridges.map(({ url }) => MAKERS.tracking(db, url)));
    const count = async () => ({ subscribed: Number(Object.values(await direct.pubSubNumSub('invalidate'))[0]), tracking: Number((await infoOf(direct, 'clients')).tracking_clients) });
    const normal = await count();
    bridges[0].holdReplies = true;
    const stalled = await count();
    bridges[0].refuse();
    await waitUntil(async () => (await count()).subscribed === 2, '구독이 빠짐');
    const cut = await count();
    return { apps: apps.length + tracked.length, normal, stalled, cut };
  },

  // ioredis의 기본값과, RESP2에서 연결 둘로 나눈 것
  async ioredis() {
    const open = (protocol) => new Redis({ host: 's1', protocol, lazyConnect: false });
    const watch = async (protocol) => {
      const [data, sub] = [open(protocol), open(protocol)];
      const [heard, errors] = [[], []];
      [data, sub].forEach((client) => client.on('error', (error) => errors.push(error.message)));
      const id = await sub.client('ID');
      await sub.subscribe('__redis__:invalidate');
      sub.on('message', (_, key) => heard.push(String(key)));
      await data.client('TRACKING', 'ON', 'REDIRECT', String(id));
      await direct.set(KEY, '1');
      await data.get(KEY);
      await direct.set(KEY, '2');
      await sleep(500);
      [data, sub].forEach((client) => client.disconnect());
      return { heard, errors };
    };
    const alone = async () => {
      const client = new Redis({ host: 's1' });
      const heard = [];
      ['message', 'messageBuffer', 'push', 'invalidate', 'error'].forEach((name) => client.on(name, (...args) => heard.push([name, String(args)])));
      const hello = await client.call('CLIENT', 'TRACKING', 'ON');
      await direct.set(KEY, '1');
      await client.get(KEY);
      await direct.set(KEY, '2');
      await sleep(500);
      client.disconnect();
      return { hello, heard };
    };
    return { alone: await alone(), resp3: await watch(3), resp2: await watch(2) };
  },

  // 조회 넷과 저장 둘을 앱 서버 두 대에서 무작위로 섞는다. 끝난 뒤 로컬과 원격에 남은 값을 DB와 견준다.
  async shuffle(name, rounds, seed) {
    const { turn, openLane, run } = createShuffle(Number(seed));
    const table = new Map();
    const db = {
      find: async (id) => { await turn(); const row = table.get(id); await turn(); return row; },
      updatePrice: async (id, price) => { await turn(); table.set(id, { name: '운동화', price }); },
    };
    const openApp = async () => {
      const [data, news] = [await openLane(), await openLane()];
      const client = await connect({ ...(name === 'tracking' ? await optionsOf('client-side caching 켜기') : {}), url: data.url });
      const readRemote = await remoteReader(client, db);
      if (name === 'tracking') return { findProduct: readRemote, client, kept: async (key) => client.get(key) };
      const sub = await connect({ url: news.url });
      const local = name === 'marked' ? new Cache({ max: 1000, ttl: 10_000 }) : undefined;
      const app = local ? { local, ...await book.evaluate('가져오는 도중의 알림도 반영하기', { local, sub, readRemote }, ['findProduct']) } : await localRead(readRemote);
      if (!local) await sub.subscribe('invalidate', (key) => app.local.delete(key));
      return { ...app, client, sub, kept: async (key) => JSON.stringify(app.local.get(key)) };
    };
    const apps = [await openApp(), await openApp()];
    // 저장마다 연결 하나를 쓰듯, 한 저장의 명령은 보낸 순서를 지킨다.
    const openWriter = async () => {
      let last = Promise.resolve();
      const send = (command) => (...args) => { last = last.then(turn).then(() => direct[command](...args)); return last; };
      const writer = { del: send('del'), publish: send('publish') };
      if (name === 'early') return async (id, price) => { await db.updatePrice(id, price); await writer.publish('invalidate', `product:${id}`); await writer.del(`product:${id}`); };
      return (await book.evaluate('지운 다음에 알리기', { client: writer, db, local: new Map(), sub: { subscribe: async () => {} } }, ['changePrice'])).changePrice;
    };
    const writers = [await openWriter(), await openWriter()];
    const stale = { local: 0, remote: 0, kept: 0 };
    for (let round = 1; round <= Number(rounds); round += 1) {
      const id = `${round}`;
      const key = `product:${id}`;
      table.set(id, { name: '운동화', price: OLD });
      if (round % 2) await run(apps.map((app) => () => app.findProduct(id)));
      // delay만큼 차례를 거르고 시작해, 저장의 앞뒤 어디에나 조회가 놓이게 한다.
      const read = (app, delay) => async () => { for (let i = 0; i <= delay; i += 1) await turn(); await app.findProduct(id); };
      const write = (change, price) => async () => { await turn(); await change(id, price); };
      await run([read(apps[0], 0), read(apps[1], round % 12), read(apps[0], round % 9), read(apps[1], round % 5), write(writers[0], NEW), write(writers[1], 11_000)]);
      await Promise.all(apps.flatMap((app) => [app.client.ping(), app.sub?.ping()]));
      const wrong = (value) => Boolean(value?.startsWith('{')) && JSON.parse(value).price !== table.get(id).price;
      const left = await Promise.all(apps.map((app) => app.kept(key)));
      const remote = await direct.get(key);
      stale.local += Number(left.some(wrong));
      stale.remote += Number(wrong(remote));
      stale.kept += Number(left.some((value) => value?.startsWith('{')));
    }
    return stale;
  },
};
const [name, ...args] = process.argv.slice(2);
report(await SCENES[name](...args));
process.exit(0);
