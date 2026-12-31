// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 코드와 스크립트는 원고에서 읽는다.
import net from 'node:net';
import { createClientPool, defineScript, WatchError } from 'redis';
import { Redis } from 'ioredis';
import { connect, createClient, host, openBridge, outcome, report, sleep, urlOf, waitUntil } from '../redis-common/client.mjs';
import { evaluate, openChapter } from '../redis-common/manuscript.mjs';
import { createShuffle } from '../redis-common/shuffle.mjs';

const book = openChapter('redis/13-interleaving');
const USER = 'user7';
const KEY = `limit:coupon:${USER}`;
const direct = await connect();
await direct.flushAll();
const times = (count, work) => Promise.all(Array.from({ length: count }, (_, i) => work(i)));

// 60초를 seconds로 바꾼 원고의 코드. 바꿀 글자가 없으면 실패한다.
const swap = (source, from, to) => { if (!source.includes(from)) throw new Error(`원고에 없음: ${from}`); return source.replace(from, to); };
const MULTI = book.codeOf('MULTI로 세기와 만료를 함께');
const LUA = book.codeOf('Lua로 세고 만료가 없으면 걸기');
const allowedOf = async (source, client) => (await evaluate(source, { client }, ['allowed'])).allowed;
const inFunction = (source) => `async function allowed(user) {\nconst key = \`limit:coupon:\${user}\`;\n${source}\n}`;
const increxArgs = (seconds) => swap(book.codeOf('INCREX로 줄이기').split('\n#')[0], 'EX 60', `EX ${seconds}`).split(/\s+/);

const METHODS = {
  readWrite: (client, seconds) => allowedOf(swap(book.codeOf('읽고 판단한 뒤 쓰기(틀린 예)'), 'EX: 60', `EX: ${seconds}`), client),
  // 첫 요청에서만 만료를 따로 건다.
  separate: async (client, seconds) => {
    const counted = await allowedOf(inFunction(book.codeOf('더한 뒤 돌아온 값으로 판단하기')), { incr: async (key) => { const used = await client.incr(key); if (used === 1) await client.expire(key, seconds); return used; } });
    return counted;
  },
  multiPlain: (client, seconds) => allowedOf(swap(MULTI, "60, 'NX'", String(seconds)), client),
  multiNx: (client, seconds) => allowedOf(swap(MULTI, '60,', `${seconds},`), client),
  lua: (client, seconds) => async (user) => await client.eval(LUA, { keys: [`limit:coupon:${user}`], arguments: [String(seconds)] }) <= 100,
  increx: (client, seconds) => async () => (await client.sendCommand(increxArgs(seconds)))[1] === 1,
};

const rawSend = async (lines) => {
  const socket = net.connect(6379, 's1');
  await new Promise((resolve) => { socket.once('connect', resolve); });
  let seen = '';
  socket.on('data', (data) => { seen += data; });
  socket.write(lines.map((line) => `${line}\r\n`).join(''));
  await waitUntil(() => seen.split('\r\n').length > lines.length, '응답');
  socket.destroy();
};
// 앱이 도중에 꺼지는 모습. 명령이 나뉘면 첫 명령 뒤에서, 하나면 응답을 받기 전에 끊는다.
const dieHalfway = {
  readWrite: async () => { const client = await connect(); const allowed = await METHODS.readWrite(client, 60); await allowed(USER); client.destroy(); },
  separate: async () => {
    const client = await connect();
    const dying = { incr: (key) => client.incr(key), expire: () => { client.destroy(); return new Promise(() => {}); } };
    const allowed = await METHODS.separate(dying, 60);
    allowed(USER);
    await waitUntil(() => !client.isOpen, '앱이 꺼짐');
  },
  multiPlain: () => rawSend(['MULTI', `INCR ${KEY}`]),
  multiNx: () => rawSend(['MULTI', `INCR ${KEY}`]),
  lua: async () => { const bridge = await openBridge(); const client = await connect({ url: bridge.url }); bridge.holdReplies = true; outcome((await METHODS.lua(client, 60))(USER)); await waitUntil(() => direct.exists(KEY), '실행됨'); bridge.close(); },
  increx: async () => { const bridge = await openBridge(); const client = await connect({ url: bridge.url }); bridge.holdReplies = true; outcome((await METHODS.increx(client, 60))(USER)); await waitUntil(() => direct.exists(KEY), '실행됨'); bridge.close(); },
};

// INCR 20개를 보내고 끊는다. lose는 응답을 버릴지 명령을 버릴지다.
const COUNT = 20;
const keysOf = () => Array.from({ length: COUNT }, (_, i) => `sent:${i}`);
const openNodeRedis = async (url) => { const client = await connect({ url }); return { incr: (key) => client.incr(key), ready: () => client.isReady, close: () => client.destroy() }; };
const openIoredis = (options) => async (url) => {
  const client = new Redis(url, options);
  client.on('error', () => {});
  await client.ping();
  return { incr: (key) => client.incr(key), ready: () => client.status === 'ready', close: () => client.disconnect() };
};
const CLIENTS = { node: openNodeRedis, io: openIoredis({}), ioOff: openIoredis({ autoResendUnfulfilledCommands: false }) };

// 스크립트를 명령처럼 부른다. 장바구니는 상품 셋을 하나씩 담는다.
const cartCode = { first: book.codeOf('1차: 새 키가 있으면 새 키에 담기'), second: book.codeOf('2차: 담을 때 옮기고 정리하기') };
const CART = { keys: ['cart:user42', 'cart:v2:user42'] };
const addBy = (client, script, id, count = 1) => client.eval(script, { ...CART, arguments: [String(id), String(count)] });
// 4장의 옛 코드: 읽고 고쳐서 통째로 쓴다.
const addOld = async (client, turn, id) => {
  const cart = JSON.parse(await client.get(CART.keys[0]) ?? '{}');
  await turn();
  cart[id] = (cart[id] ?? 0) + 1;
  await client.set(CART.keys[0], JSON.stringify(cart), { EX: 604_800 });
};
const cartNow = async () => {
  const fresh = await direct.hGetAll(CART.keys[1]);
  if (Object.keys(fresh).length) return Object.fromEntries(Object.entries(fresh).map(([id, count]) => [id, Number(count)]));
  return JSON.parse(await direct.get(CART.keys[0]) ?? '{}');
};

const COUPON = book.codeOf('한 사람 한 장, 모두 100장');
const ONCE = book.codeOf('같은 요청은 한 번만 세기');

const SCENES = {
  // 99번 쓴 사람의 요청 넷이 함께 온다. 읽고 쓰기는 모두 읽은 다음에 쓰게 한다.
  async together(name) {
    await direct.set(KEY, '99', { EX: 60 });
    let left = 4;
    const all = Promise.withResolvers();
    const gate = (client) => ({ get: async (key) => { const value = await client.get(key); left -= 1; if (!left) all.resolve(); await all.promise; return value; }, set: (...args) => client.set(...args) });
    const servers = await times(4, async () => { const client = await connect(); return METHODS[name](name === 'readWrite' ? gate(client) : client, 60); });
    const passed = (await Promise.all(servers.map((allowed) => allowed(USER)))).filter(Boolean).length;
    return { passed: 99 + passed, left: Number(await direct.get(KEY)) };
  },

  async dies(name) {
    await dieHalfway[name]();
    return { count: Number(await direct.get(KEY) ?? 0), ttl: await direct.ttl(KEY) };
  },

  // 1초로 줄인 창에서 막힌 사람이 3초 동안 계속 누른다.
  async keeps(name) {
    await direct.set(KEY, '100', { PX: 1000 });
    const allowed = await METHODS[name](direct, 1);
    const until = Date.now() + 3000;
    let passed = 0;
    while (Date.now() < until) { passed += Number(await allowed(USER)); await sleep(20); }
    return { released: passed > 0 };
  },

  // 만료 없이 남아 있던 키가 다음 요청에서 고쳐지는지 본다.
  async heals(name) {
    await direct.set(KEY, '100');
    await (await METHODS[name](direct, 60))(USER);
    return { ttl: await direct.ttl(KEY) };
  },

  async increx() {
    await direct.set(KEY, '99');
    const first = await direct.sendCommand(increxArgs(60));
    const second = await direct.sendCommand(increxArgs(60));
    const own = await direct.increx(KEY, { by: 1, upperBound: 100, expiration: { type: 'EX', value: 60, ENX: true } });
    return { first, second, own, ttl: await direct.ttl(KEY) };
  },

  async multiFails() {
    const lines = book.codeOf('가운데가 실패해도 앞뒤는 남는다').split('\n').filter((line) => line && !line.startsWith('#'));
    const [before, inside] = [lines.slice(0, lines.indexOf('MULTI')), lines.slice(lines.indexOf('MULTI') + 1, -1)];
    for (const line of before) await direct.sendCommand(line.split(' '));
    const batch = direct.multi();
    inside.forEach((line) => batch.addCommand(line.split(' ')));
    let failure;
    try { await batch.exec(); } catch (error) { failure = { name: error.constructor.name, replies: error.replies.map((reply) => reply?.message ?? reply) }; }
    return { failure, left: await direct.mGet(['coupon:left', 'coupon:first', 'coupon:tried']) };
  },
  // 스크립트는 실패한 곳에서 멈춘다. MULTI와 달리 뒤의 명령은 실행되지 않는다.
  async scriptFails() {
    await direct.set('coupon:first', 'user7');
    const { ok, message } = await outcome(direct.eval("redis.call('SET', KEYS[1], '1') redis.call('INCR', KEYS[2]) redis.call('SET', KEYS[3], '1')", { keys: ['before', 'coupon:first', 'after'] }));
    return { ok, message, left: await direct.mGet(['before', 'after']) };
  },
  // 하한을 둔 INCREX: 하나 남은 쿠폰을 둘이 가져간다.
  async increxFloor() {
    await direct.set('coupon:left', '1');
    const take = async () => (await direct.sendCommand(['INCREX', 'coupon:left', 'BYINT', '-1', 'LBOUND', '0'])).map(Number);
    return [await take(), await take()];
  },
  async queueFails() {
    await direct.set('coupon:left', '100');
    const batch = direct.multi().decr('coupon:left');
    batch.addCommand(['SADD', 'coupon:summer']);
    const result = await outcome(batch.exec());
    return { message: result.message, left: await direct.get('coupon:left') };
  },

  // 남은 수보다 많은 요청이 함께 온다.
  async watch() {
    const { takeOne } = await book.evaluate('지켜보다가 바뀌지 않았을 때만 줄이기', { WatchError }, ['takeOne']);
    await direct.set('coupon:left', '3');
    const conns = await times(4, () => connect());
    const results = await Promise.all(conns.map((conn) => outcome(takeOne(conn, 'coupon:left'))));
    const pool = createClientPool({ url: urlOf() });
    pool.on('error', () => {});
    await pool.connect();
    await direct.set('coupon:left', '1');
    const pooled = [await pool.execute((conn) => takeOne(conn, 'coupon:left')), await pool.execute((conn) => takeOne(conn, 'coupon:left'))];
    return { taken: results.map(({ value }) => value).sort(), left: await direct.get('coupon:left'), pooled };
  },
  // 함께 쓰는 연결에서는 다른 요청의 EXEC가 지켜보기를 푼다.
  async sharedWatch(kind) {
    const [shared, other] = [await connect(), await connect()];
    await direct.set('coupon:left', '1');
    await shared.watch('coupon:left');
    if (kind === 'shared') await shared.multi().incr('views').exec();
    await other.decr('coupon:left');
    const result = await outcome(shared.multi().decr('coupon:left').exec());
    return { ok: result.ok, name: result.name ?? null, left: await direct.get('coupon:left') };
  },

  async coupon() {
    await direct.set('coupon:left', '100');
    const conns = await times(4, () => connect());
    const answers = await times(600, (i) => conns[i % 4].eval(COUPON, { keys: ['coupon:got', 'coupon:left'], arguments: [`user${i % 150}`] }));
    const counts = Object.fromEntries(['ok', 'already', 'soldout'].map((answer) => [answer, answers.filter((one) => one === answer).length]));
    return { ok: counts.ok, others: counts.already + counts.soldout, left: await direct.get('coupon:left'), got: await direct.sCard('coupon:got') };
  },
  // 틀린 예: 먼저 기록하고 남은 수를 따로 줄인다. 품절인데 받은 것으로 남는다.
  async couponApart() {
    await direct.set('coupon:left', '1');
    const TAKE = openChapter('redis/03-round-trips').codeOf('남은 수를 확인하고 줄이기');
    for (const user of ['user1', 'user2']) if (await direct.sAdd('coupon:got', user)) await direct.eval(TAKE, { keys: ['coupon:left'] });
    return { left: await direct.get('coupon:left'), got: await direct.sCard('coupon:got') };
  },

  // lose: reply는 실행된 뒤 응답을 버리고, request는 닿기 전에 버린다.
  async lost(name, lose, resend) {
    const bridge = await openBridge();
    const client = await CLIENTS[name](bridge.url);
    const keys = keysOf();
    bridge[lose === 'reply' ? 'holdReplies' : 'holdRequests'] = true;
    const send = (key) => client.incr(key);
    const asked = keys.map((key) => outcome(send(key).catch((error) => { if (resend !== 'yes') throw error; return send(key); })));
    if (lose === 'reply') await waitUntil(async () => (await direct.mGet(keys)).every((value) => value === '1'), '실행됨');
    else await sleep(300);
    bridge.holdReplies = false;
    bridge.holdRequests = false;
    bridge.cut();
    const results = await Promise.all(asked);
    await waitUntil(() => client.ready(), '다시 붙음');
    const failed = results.filter(({ ok }) => !ok);
    return { failed: failed.length, names: [...new Set(failed.map(({ name: type }) => type))], values: [...new Set(await direct.mGet(keys))] };
  },

  // 12장의 시간 제한에 걸린 INCR
  async timedOut() {
    const client = await connect({ commandOptions: { timeout: 100, rejectInFlight: true } });
    await host('pause');
    const seen = await outcome(client.incr(KEY));
    await host('resume');
    return { name: seen.name, value: await waitUntil(() => direct.get(KEY), '실행됨') };
  },

  // 요청 번호를 붙이고, 응답을 잃은 뒤 같은 번호로 다시 보낸다.
  async numbered(lose) {
    const bridge = await openBridge();
    const client = await connect({ url: bridge.url });
    const send = () => client.eval(ONCE, { keys: ['seen:q1', KEY], arguments: ['600'] });
    bridge[lose === 'reply' ? 'holdReplies' : 'holdRequests'] = true;
    const first = outcome(send());
    if (lose === 'reply') await waitUntil(() => direct.exists(KEY), '실행됨'); else await sleep(300);
    bridge.holdReplies = false;
    bridge.holdRequests = false;
    bridge.cut();
    const lost = !(await first).ok;
    return { lost, again: await send(), value: await direct.get(KEY), ttl: await direct.ttl('seen:q1') };
  },

  // 60초를 1초로 줄인 창의 경계
  async boundary() {
    const allowed = await METHODS.multiNx(direct, 1);
    let passed = Number(await allowed(USER));
    await waitUntil(async () => await direct.pTTL(KEY) < 200, '창의 끝');
    const startedAt = Date.now();
    passed = (await times(99, () => allowed(USER))).filter(Boolean).length;
    await waitUntil(async () => !(await direct.exists(KEY)), '만료');
    passed += (await times(100, () => allowed(USER))).filter(Boolean).length;
    return { passed, within: Date.now() - startedAt < 600 };
  },

  // 담기를 명령 하나씩 무작위로 섞는다. old는 4장의 옛 코드, first와 second는 두 번의 배포다.
  async carts(pair, rounds, seed) {
    const { turn, openLane, run } = createShuffle(Number(seed));
    const [a, b, c] = [await connect({ url: (await openLane()).url }), await connect({ url: (await openLane()).url }), await connect({ url: (await openLane()).url })];
    const add = { old: (client, id) => addOld(client, turn, id), first: (client, id) => addBy(client, cartCode.first, id), second: (client, id) => addBy(client, cartCode.second, id) };
    const [left, right] = pair.split('-');
    const seen = { rounds: 0, right: 0, missing: 0, extra: 0 };
    for (let i = 0; i < Number(rounds); i += 1) {
      await direct.del(CART.keys);
      await direct.set(CART.keys[0], JSON.stringify({ 1: 1 }));
      const before = async (work) => { await turn(); await work(); };
      await run([() => before(() => add[left](a, 7)), () => before(() => add[right](b, 9)), () => before(() => add[left](c, 7))]);
      // 마지막 배포 뒤의 담기 하나가 남은 것을 모두 옮긴다.
      if (right === 'second') await addBy(direct, cartCode.second, 5);
      const cart = await cartNow();
      const want = { 1: 1, 7: 2, 9: 1 };
      const [low, high] = [Object.keys(want).some((id) => (cart[id] ?? 0) < want[id]), Object.keys(want).some((id) => (cart[id] ?? 0) > want[id])];
      seen.rounds += 1;
      seen.missing += Number(low);
      seen.extra += Number(high);
      seen.right += Number(!low && !high);
    }
    return seen;
  },
  // 조회의 두 명령 사이에 장바구니가 옮겨진다.
  async cartRead() {
    await direct.set(CART.keys[0], JSON.stringify({ 1: 1 }));
    const fresh = await direct.exists(CART.keys[1]);
    await addBy(direct, cartCode.second, 7);
    const old = await direct.get(CART.keys[0]);
    const once = await direct.eval("if redis.call('EXISTS', KEYS[2]) == 1 then return redis.call('HGETALL', KEYS[2]) end return redis.call('GET', KEYS[1])", { keys: CART.keys });
    return { apart: [fresh, old], once };
  },
  // 옮겨진 장바구니에 1차 코드가 담고 뺀다.
  async firstOnMoved() {
    await direct.hSet(CART.keys[1], { 1: 1 });
    await direct.expire(CART.keys[1], 60);
    const added = await addBy(direct, cartCode.first, 7, 2);
    const ttl = await direct.ttl(CART.keys[1]);
    const removed = await addBy(direct, cartCode.first, 7, -2);
    return { added, ttl, removed, left: await direct.hGetAll(CART.keys[1]) };
  },
  async cartCleans() {
    await direct.set(CART.keys[0], JSON.stringify({ 1: 1, 3: 0 }));
    const first = await addBy(direct, cartCode.second, 7, 2);
    const moved = [await direct.exists(CART.keys[0]), await direct.hGetAll(CART.keys[1]), await direct.ttl(CART.keys[1])];
    const zero = await addBy(direct, cartCode.second, 7, -2);
    return { first, moved, zero, left: await direct.hGetAll(CART.keys[1]), stringTtl: await (async () => { await direct.del(CART.keys); await addBy(direct, cartCode.first, 7); return direct.ttl(CART.keys[0]); })() };
  },

  async scripts() {
    const script = defineScript({ SCRIPT: LUA, NUMBER_OF_KEYS: 1, parseCommand: (parser, key, seconds) => { parser.pushKey(key); parser.push(seconds); }, transformReply: (reply) => reply });
    const client = createClient({ url: urlOf(), scripts: { count: script } });
    client.on('error', () => {});
    await client.connect();
    const first = await client.count(KEY, '60');
    await direct.scriptFlush();
    const raw = await outcome(direct.evalSha(script.SHA1, { keys: [KEY], arguments: ['60'] }));
    return { first, sha: script.SHA1.length, raw: raw.message, again: await client.count(KEY, '60') };
  },

  // 횟수 제한 넷을 명령 하나씩 무작위로 섞는다.
  async shuffle(name, rounds, seed) {
    const { turn, openLane, run } = createShuffle(Number(seed));
    const servers = [];
    for (let i = 0; i < 4; i += 1) {
      const client = await connect({ url: (await openLane()).url });
      const paced = name === 'readWrite' ? { get: async (key) => { await turn(); return client.get(key); }, set: async (...args) => { await turn(); return client.set(...args); } } : client;
      servers.push(await METHODS[name](paced, 60));
    }
    const seen = { rounds: 0, over: 0, most: 0 };
    for (let i = 0; i < Number(rounds); i += 1) {
      await direct.set(KEY, '99', { EX: 60 });
      let passed = 99;
      await run(servers.map((allowed) => async () => { await turn(); const ok = await allowed(USER); passed += Number(ok); }));
      seen.rounds += 1;
      seen.over += Number(passed > 100);
      seen.most = Math.max(seen.most, passed);
    }
    return seen;
  },
};

const [name, ...args] = process.argv.slice(2);
report(await SCENES[name](...args));
process.exit(0);
