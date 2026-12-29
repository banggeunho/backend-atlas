// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 겹치는 순서는 가짜 DB의 멈춤으로 정한다.
import { randomUUID } from 'node:crypto';
import { connect, infoOf, outcome, report, waitUntil } from '../redis-common/client.mjs';
import { createFakeDb } from '../redis-common/fake-db.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';
import { createShuffle } from '../redis-common/shuffle.mjs';

const KEY = 'product:42';
const [OLD, NEW] = [12_000, 10_000];
const book = openChapter('redis/09-stale-values');
const client = await connect();
await client.flushAll();

// 상품 하나가 든 DB. 트랜잭션은 끝날 때 커밋하고, 그 전에는 남에게 보이지 않는다.
const openShop = () => {
  const db = createFakeDb({ 42: { name: '운동화', price: OLD, version: 1 } });
  let version = 1;
  const updatePrice = async (id, price) => {
    const row = { name: '운동화', price, version: version += 1 };
    await db.save(id, row);
    return row;
  };
  const transaction = async (work) => {
    const waiting = [];
    await work({ updatePrice: async (...args) => { waiting.push(args); } });
    for (const args of waiting) await updatePrice(...args);
  };
  return Object.assign(db, { updatePrice, transaction });
};

const FILL = book.codeOf('내 표식일 때만 값으로 바꾸기');
const NEWER = book.codeOf('버전이 더 클 때만 쓰기');
const plain = (db, via = client) => book.evaluate('흔히 쓰는 조회와 저장', { client: via, db }, ['findProduct', 'changePrice']);
const marked = async (db, { via = client, uuid = randomUUID } = {}) => {
  const { findProduct } = await book.evaluate('표식을 남기고 조회하기', { client: via, db, FILL, randomUUID: uuid }, ['findProduct']);
  return { findProduct, changePrice: (await plain(db, via)).changePrice };
};
const putVersion = (via, row, key = KEY, ttl = '600') => via.eval(NEWER, { keys: [key], arguments: [String(row.version), JSON.stringify(row), ttl] });
// 쓴 뒤에 DB와 버전을 견주는 세 가지. until이 원고의 코드다.
const PUTS = {
  never: () => putVersion,
  // 버전이 올랐을 때 한 번만 다시 쓴다.
  once: (db) => async (via, row) => {
    await putVersion(via, row);
    const now = await db.find(42);
    if (now.version !== row.version) await putVersion(via, now);
  },
  until: (db) => async (via, row) => {
    const { putNewest } = await book.evaluate('DB와 버전이 같을 때까지 다시 쓰기', { db, put: (id, saved) => putVersion(via, saved), drop: () => via.del(KEY) }, ['putNewest']);
    await putNewest(42, row);
  },
};
const versioned = (db, via = client, { reader = 'until', writer = 'until' } = {}) => ({
  findProduct: async (id) => {
    const body = await via.hGet(KEY, 'body');
    if (body) return JSON.parse(body);
    const row = await db.find(id);
    await PUTS[reader](db)(via, row);
    return row;
  },
  changePrice: async (id, price) => { await PUTS[writer](db)(via, await db.updatePrice(id, price)); },
});
const twice = async (db, via) => {
  const { findProduct, changePrice } = await plain(db, via);
  return { findProduct, changePrice: async (id, price) => { await changePrice(id, price); return () => via.del(KEY); } };
};
const METHODS = { delete: plain, twice, version: versioned, marker: (db, via) => marked(db, { via }) };

const SHUFFLED = {
  delete: plain,
  marker: METHODS.marker,
  versionOnly: (db, via) => versioned(db, via, { reader: 'never', writer: 'never' }),
  versionReader: (db, via) => versioned(db, via, { reader: 'until', writer: 'never' }),
  versionOnce: (db, via) => versioned(db, via, { reader: 'once', writer: 'once' }),
  versionBoth: versioned,
};

const priceOf = async (reader) => (await reader.findProduct(42)).price;
// 조회 하나를 DB에서 읽은 뒤에 세워 둔다. finish()로 풀면 끝날 때까지 기다린다.
const pauseReader = async (db, reader) => {
  const hold = db.holdNext('afterRead');
  const done = reader.findProduct(42);
  await hold.reached;
  return { finish: async () => { hold.release(); return done; } };
};

const ORDERS = {
  // 채우기가 끝난 뒤에 캐시를 고친다. 커밋은 채우기보다 먼저다.
  async fillFirst(db, a, b) {
    const reader = await pauseReader(db, a);
    const commit = db.holdNext('afterWrite');
    const saving = b.changePrice(42, NEW);
    await commit.reached;
    await reader.finish();
    commit.release();
    await saving;
  },
  async fillLast(db, a, b) {
    const reader = await pauseReader(db, a);
    await b.changePrice(42, NEW);
    await reader.finish();
  },
  // 한 번 더 지우기: 채우기가 두 지우기 사이에 온다.
  async fillBetween(db, a, b) {
    const reader = await pauseReader(db, a);
    const again = await b.changePrice(42, NEW);
    await reader.finish();
    await again();
  },
  async fillAfterBoth(db, a, b) {
    const reader = await pauseReader(db, a);
    await (await b.changePrice(42, NEW))();
    await reader.finish();
  },
  // 커밋한 바로 뒤 앱 서버의 연결이 사라져 캐시에 아무것도 보내지 못한다.
  async writerDies(db, a, b, writer) {
    await a.findProduct(42);
    const commit = db.holdNext('afterWrite');
    const saving = outcome(b.changePrice(42, NEW));
    await commit.reached;
    writer.destroy();
    commit.release();
    const { ok } = await saving;
    if (ok) throw new Error('캐시에 닿으면 안 되는 순서');
  },
};

const listShop = async (via = client) => {
  const db = openShop();
  const { listKey, dropLists } = await book.evaluate('세대 번호로 목록을 한꺼번에 버리기', { client: via, randomUUID }, ['listKey', 'dropLists']);
  const fill = async (key) => {
    const row = await db.find(42);
    await client.set(key, JSON.stringify([row]), { EX: 60 });
    return row.price;
  };
  const read = async () => {
    const key = await listKey('shoes');
    if (!key) return (await db.find(42)).price;
    const saved = await client.get(key);
    return saved ? JSON.parse(saved)[0].price : fill(key);
  };
  return { db, listKey, dropLists, fill, read };
};
const nowMs = async () => { const [s, us] = await client.sendCommand(['TIME']); return Number(s) * 1000 + Number(us) / 1000; };

const modes = {
  async order(method, order) {
    const [db, writer] = [openShop(), await connect()];
    const [a, b, next] = [await METHODS[method](db, client), await METHODS[method](db, writer), await METHODS[method](db, client)];
    await ORDERS[order](db, a, b, writer);
    return { price: await priceOf(next), db: (await db.find(42)).price };
  },
  // 아무도 멈추지 않는다. 지운 뒤, 커밋되기 전에 온 조회일 뿐이다.
  async beforeCommit(method) {
    const db = openShop();
    const reader = await METHODS[method](db, client);
    await reader.findProduct(42);
    const commit = db.holdNext('beforeWrite');
    const saving = book.evaluate('커밋하기 전에 지우는 실수', { db, client });
    await commit.reached;
    const deleted = await client.exists(KEY);
    const during = await priceOf(reader);
    commit.release();
    await saving;
    return { deleted, during, price: await priceOf(reader), db: (await db.find(42)).price };
  },
  async versionGone(recheck) {
    const db = openShop();
    const [a, b] = [versioned(db, client, { reader: recheck }), versioned(db)];
    const reader = await pauseReader(db, a);
    await b.changePrice(42, NEW);
    await client.del(KEY);
    await reader.finish();
    return { price: await priceOf(b) };
  },
  // 조회가 없어도 된다. 먼저 커밋한 저장이 새 버전이 사라진 뒤에 도착한다.
  async lateWriter(recheck) {
    const db = openShop();
    const writer = versioned(db, client, { writer: recheck });
    const commit = db.holdNext('afterWrite');
    const late = writer.changePrice(42, NEW);
    await commit.reached;
    await writer.changePrice(42, 11_000);
    await client.del(KEY);
    commit.release();
    await late;
    return { price: await priceOf(writer), db: (await db.find(42)).price };
  },
  // 확인하기 전에 꺼지면 되풀이하는 코드도 옛 값을 남긴다.
  async versionReaderDies() {
    const [db, dying] = [openShop(), await connect()];
    const reader = await pauseReader(db, versioned(db, dying));
    await db.updatePrice(42, NEW);
    const check = db.holdNext('beforeRead');
    const done = outcome(reader.finish());
    await check.reached;
    dying.destroy();
    check.release();
    await done;
    return { price: await priceOf(versioned(db)) };
  },
  // 확인할 때마다 버전이 올라 있거나 행이 지워졌으면 옛 값 대신 빈 키를 남긴다.
  async versionGivesUp(kind) {
    const db = openShop();
    const row = await db.find(42);
    let reads = 0;
    const find = async () => { reads += 1; return kind === 'deleted' ? null : { ...row, version: 1 + reads }; };
    await PUTS.until({ find })(client, row);
    return { reads, left: await client.exists(KEY) };
  },
  async oldTypeKey() {
    await client.set(KEY, '{}');
    return outcome(putVersion(client, { price: NEW, version: 2 }));
  },
  // 두 저장이 커밋한 순서와 캐시에 도착한 순서가 뒤바뀐다.
  async swappedWrites() {
    const [older, newer] = [{ price: 10_000, version: 2 }, { price: 11_000, version: 3 }];
    await client.set(KEY, JSON.stringify(newer));
    await client.set(KEY, JSON.stringify(older));
    const blind = JSON.parse(await client.get(KEY)).price;
    await client.del(KEY);
    const accepted = [await putVersion(client, newer), await putVersion(client, older), await putVersion(client, newer, KEY, '5')];
    return { blind, accepted, ttl: await client.ttl(KEY), kept: JSON.parse(await client.hGet(KEY, 'body')).price };
  },
  // 조회 A가 멈춘 사이 저장 B와 조회 C가 지나간다.
  async markers(kind) {
    const db = openShop();
    const uuid = kind === 'same' ? () => 'same' : randomUUID;
    const [a, reader] = [await marked(db, { uuid }), await marked(db, { uuid })];
    const pausedA = await pauseReader(db, a);
    await reader.changePrice(42, NEW);
    const pausedC = await pauseReader(db, reader);
    await pausedA.finish();
    const afterA = await client.get(KEY);
    await pausedC.finish();
    return { afterA: afterA.startsWith('fill:') ? 'marker' : JSON.parse(afterA).price, price: await priceOf(reader) };
  },
  async markerExpired(changed) {
    const db = openShop();
    const reader = await marked(db);
    const paused = await pauseReader(db, reader);
    await client.pExpire(KEY, 1);
    await waitUntil(async () => !(await client.exists(KEY)), '표식 만료');
    if (changed === 'true') await db.updatePrice(42, NEW);
    const answered = (await paused.finish()).price;
    const left = await client.exists(KEY);
    return { answered, left, price: await priceOf(reader) };
  },
  // 표식보다 DB를 먼저 읽는다. 표식은 지운 뒤에 남으므로 막지 못한다.
  async markAfterRead() {
    const db = openShop();
    const row = await db.find(42);
    await (await plain(db)).changePrice(42, NEW);
    await client.set(KEY, 'fill:late', { condition: 'NX', EX: 10 });
    const filled = await client.eval(FILL, { keys: [KEY], arguments: ['fill:late', JSON.stringify(row), '50'] });
    return { filled, price: await priceOf(await marked(db)) };
  },
  // 옛 코드가 늦게 넣은 값은 표식 코드도 10분짜리로 읽는다. 배포 뒤 SCAN으로 지우면 바로 새 값이다.
  async rollout() {
    const db = openShop();
    const paused = await pauseReader(db, await plain(db));
    const reader = await marked(db);
    await reader.changePrice(42, NEW);
    await paused.finish();
    const [during, ttl] = [await priceOf(reader), await client.ttl(KEY)];
    for await (const keys of client.scanIterator({ MATCH: 'product:*' })) if (keys.length) await client.del(keys);
    return { during, ttl, swept: await priceOf(reader) };
  },
  // 먼저 잡은 스냅샷에서 읽는 조회. DB의 이 동작 자체는 PostgreSQL에서 따로 확인했다.
  async snapshotRead() {
    const db = openShop();
    const row = await db.find(42);
    const writer = await marked(db);
    await writer.changePrice(42, NEW);
    await (await marked({ find: async () => row })).findProduct(42);
    return { price: await priceOf(writer) };
  },
  // DB에서 찾은 결과와 캐시에서 찾은 결과의 모양
  async shapes(kind) {
    const db = createFakeDb({ 42: { name: '운동화', price: OLD, updatedAt: new Date(0) } });
    const reader = kind === 'plain' ? await plain(db) : await marked(db);
    const [first, second] = [await reader.findProduct(42), await reader.findProduct(42)];
    const missing = [await reader.findProduct(404), await reader.findProduct(404)];
    return { first, second, types: [typeof first.updatedAt, typeof second.updatedAt], reads: db.reads, missing };
  },
  // 표식을 남긴 앱 서버가 꺼진다. 다른 조회는 답하지만 표식이 만료될 때까지 채우지 못한다.
  async markerOwnerDies() {
    const [db, dying] = [openShop(), await connect()];
    const paused = await pauseReader(db, await marked(db, { via: dying }));
    dying.destroy();
    await outcome(paused.finish());
    const before = db.reads;
    const reader = await marked(db);
    const prices = [];
    for (let i = 0; i < 5; i += 1) prices.push(await priceOf(reader));
    const during = db.reads - before;
    await client.pExpire(KEY, 1);
    await waitUntil(async () => !(await client.exists(KEY)), '표식 만료');
    for (let i = 0; i < 5; i += 1) prices.push(await priceOf(reader));
    return { prices: [...new Set(prices)], during, after: db.reads - before - during };
  },
  // 표식이 DB 조회보다 먼저 만료되면 몇 번을 읽어도 캐시가 비어 있다.
  async shortMarker() {
    const db = openShop();
    const reader = await marked(db);
    for (let i = 0; i < 3; i += 1) {
      const paused = await pauseReader(db, reader);
      await client.pExpire(KEY, 1);
      await waitUntil(async () => !(await client.exists(KEY)), '표식 만료');
      await paused.finish();
    }
    return { reads: db.reads, keys: await client.dbSize() };
  },
  async lifetimes() {
    const db = openShop();
    const reader = await marked(db);
    const paused = await pauseReader(db, reader);
    const [mark, markTtl] = [await client.get(KEY), await client.ttl(KEY)];
    await paused.finish();
    return { mark, markTtl, valueTtl: await client.ttl(KEY), oldCode: (await outcome(Promise.resolve().then(() => { try { JSON.parse(mark); return 'ok'; } catch (error) { return error.name; } }))).value };
  },
  // 지운 뒤에 온 조회가 아직 옛 값인 레플리카에서 읽는다.
  async replica() {
    const [primary, lagging] = [openShop(), openShop()];
    const [writer, reader] = [await marked(primary), await marked(lagging)];
    await writer.changePrice(42, NEW);
    await reader.findProduct(42);
    return { price: await priceOf(writer), db: (await primary.find(42)).price };
  },
  async ifeq(kind) {
    await client.set(KEY, 'fill:m1');
    if (kind === 'gone') await client.del(KEY);
    if (kind === 'other') await client.set(KEY, 'fill:m2');
    const answer = await client.set(KEY, 'new', { condition: 'IFEQ', matchValue: 'fill:m1', EX: 50 });
    return { answer, left: await client.get(KEY), ttl: await client.ttl(KEY) };
  },
  // 목록에 가격을 담으면 상세를 지워도 옛 값이 남는다.
  async listWithPrice() {
    const { db, fill } = await listShop();
    await fill('list:shoes');
    await (await plain(db)).changePrice(42, NEW);
    return { detail: await priceOf(await plain(db)), list: JSON.parse(await client.get('list:shoes'))[0].price };
  },
  // 원고의 번호 목록. 늦은 채우기를 겹쳐도 상세와 목록이 새 값이다.
  async listOfIds() {
    const db = openShop();
    for (const id of [7, 9]) await db.save(id, { name: `상품 ${id}`, price: id * 1_000, version: 1 });
    await client.set('list:shoes', JSON.stringify([42, 7, 9]));
    const reader = await marked(db);
    await reader.findProduct(7);
    const read = async () => (await book.evaluate('번호 목록에서 상세를 모아 읽기', { client, findProduct: reader.findProduct, fillList: async () => { throw new Error('목록이 있는데 채움'); } }, ['products'])).products.map(({ price }) => price);
    const paused = await pauseReader(db, reader);
    const whileMarked = await read();
    await reader.changePrice(42, NEW);
    await paused.finish();
    return { whileMarked, after: await read(), detail: await priceOf(reader) };
  },
  // 목록 키가 없거나, 비었거나, 지워진 상품의 번호가 남았을 때
  async listEdges() {
    const db = openShop();
    const reader = await marked(db);
    const fillList = async (key) => { await client.set(key, '[42,404]', { EX: 60 }); return [42, 404]; };
    const read = async () => (await book.evaluate('번호 목록에서 상세를 모아 읽기', { client, findProduct: reader.findProduct, fillList }, ['products'])).products.map(({ price }) => price);
    const [filled, again] = [await read(), await read()];
    await client.set('list:shoes', '[]');
    return { filled, again, empty: await read() };
  },
  async generation() {
    const { db, listKey, dropLists, fill, read } = await listShop();
    const oldKey = await listKey('shoes');
    const hold = db.holdNext('afterRead');
    const late = fill(oldKey);
    await hold.reached;
    await db.updatePrice(42, NEW);
    await dropLists();
    hold.release();
    await late;
    const price = await read();
    const newKey = await listKey('shoes');
    return { changed: oldKey !== newKey, old: JSON.parse(await client.get(oldKey))[0].price, oldTtl: await client.ttl(oldKey), price };
  },
  // SET NX와 다시 읽기 사이에 세대 키가 또 사라진다.
  async generationVanishes() {
    const gone = { get: async (key) => { await client.del(key); return client.get(key); }, set: (...args) => client.set(...args) };
    const { listKey, read } = await listShop(gone);
    return { key: await listKey('shoes'), price: await read(), saved: await client.keys('list:*:shoes') };
  },
  async generationNamedLate() {
    const { db, listKey, dropLists, read } = await listShop();
    const row = await db.find(42);
    await db.updatePrice(42, NEW);
    await dropLists();
    await client.set(await listKey('shoes'), JSON.stringify([row]));
    return { price: await read() };
  },
  // 세대를 담은 키가 사라진 뒤: 숫자로 다시 세기와 겹치지 않는 값.
  async generationLost(kind) {
    const { db, listKey, dropLists, fill, read } = await listShop();
    if (kind === 'uuid') {
      await fill(await listKey('shoes'));
      await db.updatePrice(42, NEW);
      await dropLists();
      await client.del('list:gen');
      return { price: await read() };
    }
    const numbered = async () => { await client.set('list:gen', '1', { condition: 'NX' }); return `list:${await client.get('list:gen')}:shoes`; };
    await fill(await numbered());
    await db.updatePrice(42, NEW);
    await client.incr('list:gen');
    await fill(await numbered());
    await client.del('list:gen');
    return { price: JSON.parse(await client.get(await numbered()))[0].price };
  },
  // 진단: 채운 때와 DB에 남은 수정 시각을 견준다. 수정 시각은 커밋보다 이른, 문장을 보낸 때로 잡는다.
  async filledAt(kind) {
    const db = openShop();
    const reader = await plain(db);
    let changedAt;
    const pass = async () => { const from = await nowMs(); await waitUntil(async () => await nowMs() > from + 5, '시각 차이'); };
    const stamp = async () => { await pass(); changedAt = await nowMs(); await pass(); };
    const cases = {
      normal: async () => { await stamp(); await reader.changePrice(42, NEW); await reader.findProduct(42); },
      late: async () => { const paused = await pauseReader(db, reader); await stamp(); await reader.changePrice(42, NEW); await paused.finish(); },
      early: async () => {
        await stamp();
        const commit = db.holdNext('beforeWrite');
        const saving = book.evaluate('커밋하기 전에 지우는 실수', { db, client });
        await commit.reached;
        await reader.findProduct(42);
        commit.release();
        await saving;
      },
      failed: async () => { await reader.findProduct(42); await stamp(); await db.updatePrice(42, NEW); },
    };
    await cases[kind]();
    const filledAt = await client.pExpireTime(KEY) - 600_000;
    const byTtl = await nowMs() - (600_000 - await client.pTTL(KEY));
    return { filledAfterChange: filledAt > changedAt, same: Math.abs(filledAt - byTtl) < 50, stale: (await priceOf(reader)) !== NEW };
  },
  // 조회 둘과 저장 둘의 명령을 하나씩 무작위로 섞고, 그사이 키를 gone번 지운다.
  async shuffle(name, rounds, seed, gone) {
    const { turn, run } = createShuffle(Number(seed));
    const late = (target, names) => Object.fromEntries(names.map((command) => [command, async (...args) => { await turn(); return target[command](...args); }]));
    const via = late(client, ['get', 'set', 'eval', 'del', 'hGet']);
    let stale = 0;
    for (let round = 1; round <= Number(rounds); round += 1) {
      await client.del(KEY);
      const shop = openShop();
      const db = { ...late(shop, ['find', 'updatePrice']) };
      const app = await SHUFFLED[name](db, via);
      const read = (delay) => async () => { for (let i = 0; i < delay; i += 1) await turn(); await app.findProduct(42); };
      await run([read(0), read(round % 9), () => app.changePrice(42, NEW), () => app.changePrice(42, 11_000),
        ...Array.from({ length: Number(gone) }, (_, i) => async () => { for (let k = 0; k < (round * (i + 3)) % 11; k += 1) await turn(); await via.del(KEY); })]);
      const left = name.startsWith('version') ? await client.hGet(KEY, 'body') : await client.get(KEY);
      stale += Number(Boolean(left?.startsWith('{')) && JSON.parse(left).price !== (await shop.find(42)).price);
    }
    return stale;
  },
  async delCounts() {
    return { empty: await client.del(KEY), commands: (await infoOf(client, 'commandstats')).cmdstat_del !== undefined };
  },
};
const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
