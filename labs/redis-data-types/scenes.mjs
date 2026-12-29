// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 두 기기의 순서는 앞의 응답을 받은 뒤 다음 명령을 보내 정한다.
import net from 'node:net';
import { connect, infoOf, outcome, report, waitUntil } from '../redis-common/client.mjs';
import { createFakeDb } from '../redis-common/fake-db.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const CART = 'cart:user42';
const NEW_CART = 'cart:v2:user42';
const book = openChapter('redis/04-data-types');
const [phone, pc] = [await connect(), await connect()];
await phone.flushAll();

// 두 기기가 모두 읽은 뒤에 차례로 쓴다.
const bothReadThenWrite = async (read, write) => {
  const [seenByPhone, seenByPc] = [await read(phone), await read(pc)];
  await write(phone, seenByPhone, '7');
  await write(pc, seenByPc, '9');
};

// 옛 코드는 price가 숫자, 새 코드는 { amount, currency }라고 믿는다.
const SHAPES = {
  old: { make: (row) => ({ price: row.price }), isMine: (value) => Number.isInteger(value?.price), show: (value) => value.price - 1_000 },
  new: { make: (row) => ({ price: { amount: row.price, currency: 'KRW' } }), isMine: (value) => Number.isInteger(value?.price?.amount) && value.price.currency === 'KRW', show: (value) => value.price.amount - 1_000 },
};
const POLICIES = {
  trust: { key: () => 'product:42', accept: () => true },
  check: { key: () => 'product:42', accept: (shape, value) => SHAPES[shape].isMine(value) },
  version: { key: (shape) => (shape === 'old' ? 'product:v1:42' : 'product:v2:42'), accept: (shape, value) => SHAPES[shape].isMine(value) },
};
const visit = async (db, policy, shape) => {
  const saved = JSON.parse(await phone.get(policy.key(shape)));
  if (saved && policy.accept(shape, saved)) return SHAPES[shape].show(saved);
  const fresh = SHAPES[shape].make(await db.find(42));
  await phone.set(policy.key(shape), JSON.stringify(fresh), { EX: 600 });
  return SHAPES[shape].show(fresh);
};

// 회원마다 한 장만 받아들이는 발급 기록. 유니크 제약은 저장하는 순간에 본다.
const createCouponDb = ({ unique = true } = {}) => {
  const issued = [];
  const db = { issued, failNext: false, hold: null };
  return Object.assign(db, {
    saveCoupon: async (userId) => {
      const hold = db.hold;
      db.hold = null;
      if (hold) { hold.arrive.resolve(); await hold.release.promise; }
      if (db.failNext) { db.failNext = false; throw new Error('저장 실패'); }
      if (unique && issued.includes(userId)) return false;
      issued.push(userId);
      return true;
    },
  });
};
const openCoupons = async (options) => {
  await phone.del('coupon:summer');
  const db = createCouponDb(options);
  const set = { failNext: false };
  const client = { sAdd: async (...args) => {
    if (!set.failNext) return phone.sAdd(...args);
    set.failNext = false;
    throw new Error('기록 실패');
  } };
  const logged = [];
  const { receive } = await book.evaluate('발급을 정한 뒤 집합에 기록하기', { client, db, log: { error: (error) => logged.push(error.message) } }, ['receive']);
  return { db, set, logged, receive };
};
// 문자열 장바구니를 해시로 옮긴다.
const moveCart = async () => {
  const old = JSON.parse(await pc.get(CART));
  const goneAt = await pc.pExpireTime(CART);
  if (!old || goneAt === -2 || await pc.exists(NEW_CART)) return;
  const move = pc.multi().hSet(NEW_CART, Object.fromEntries(Object.entries(old).map(([id, count]) => [id, String(count)])));
  if (goneAt > 0) move.pExpireAt(NEW_CART, goneAt);
  await move.del(CART).exec();
};
// 새 키가 있으면 새 키에, 없으면 옛 문자열에 담는다. 읽고 쓰는 사이에 middle을 끼운다.
const addToEither = async (id, middle = async () => {}) => {
  if (await phone.exists(NEW_CART)) return phone.hIncrBy(NEW_CART, id, 1);
  const cart = JSON.parse(await phone.get(CART));
  await middle();
  return phone.set(CART, JSON.stringify({ ...cart, [id]: 1 }));
};

const modes = {
  // 저장이 한 번 실패한 뒤 다시 누르고, 한 번 더 누른다.
  async couponRetry() {
    const { db, receive } = await openCoupons();
    db.failNext = true;
    const first = await outcome(receive('user7'));
    const naive = await phone.sIsMember('coupon:summer', 'user7');
    return { first: first.ok, recorded: naive, issuedAfterFailure: db.issued.length, second: await receive('user7'), third: await receive('user7'), issued: db.issued.length };
  },
  // 발급은 됐는데 집합에 기록하지 못한다. 다시 누르면 채워진다.
  async couponUnrecorded() {
    const { set, logged, receive } = await openCoupons();
    set.failNext = true;
    const first = await receive('user7');
    const missing = await phone.sIsMember('coupon:summer', 'user7');
    return { first, missing, logged, second: await receive('user7'), recorded: await phone.sIsMember('coupon:summer', 'user7') };
  },
  // 첫 요청이 저장하기 직전에 멈춘 사이 둘째 요청이 끝난다. 그다음 스무 번을 한꺼번에 누른다.
  async couponTwice(unique) {
    const { db, receive } = await openCoupons({ unique: unique === 'unique' });
    const hold = { arrive: Promise.withResolvers(), release: Promise.withResolvers() };
    db.hold = hold;
    const first = receive('user7');
    await hold.arrive.promise;
    const second = await receive('user7');
    hold.release.resolve();
    const answers = [await first, second];
    const crowd = await Promise.all(Array.from({ length: 20 }, () => receive('user9')));
    return { answers, issued: db.issued.filter((id) => id === 'user7').length, crowd: crowd.filter((answer) => answer === '발급').length };
  },
  // HINCRBY는 온전히, EXPIRE는 앞부분만 도착한 채 연결이 끊긴다.
  async cutBetween() {
    const socket = net.connect(6379, 's1');
    const line = (...args) => `*${args.length}\r\n${args.map((arg) => `$${arg.length}\r\n${arg}\r\n`).join('')}`;
    socket.write(line('HINCRBY', CART, '7', '1') + line('EXPIRE', CART, '604800').slice(0, 20));
    await waitUntil(() => phone.exists(CART), 'HINCRBY가 실행됨');
    socket.destroy();
    const lost = await phone.ttl(CART);
    await book.evaluate('상품 하나만 고치는 장바구니', { client: phone, userId: 'user42', productId: 7 }, []);
    return { lost, next: await phone.ttl(CART) };
  },
  async minus() {
    await phone.hSet(CART, '7', '1');
    return { left: await phone.hIncrBy(CART, '7', -1), fields: await phone.hGetAll(CART) };
  },
  // 106에 본 기록이 들어간 뒤, 103에 본 요청이 늦게 도착한다.
  async lateView(...options) {
    await phone.zAdd('recent', [[104, '4'], [105, '5'], [106, '3']].map(([score, value]) => ({ score, value })));
    await phone.sendCommand(['ZADD', 'recent', ...options, '103', '3']);
    await phone.sendCommand(['ZADD', 'recent', ...options, '107', '8']);
    return phone.zRange('recent', 0, -1, { REV: true });
  },
  // 버전을 나눈 배포 중에 가격을 바꾼다. owner가 바꾸고 names에 적힌 키를 지운다.
  async changePrice(owner, names) {
    const db = createFakeDb({ 42: { price: 10_000 } });
    const look = async () => ({ old: await visit(db, POLICIES.version, 'old'), new: await visit(db, POLICIES.version, 'new') });
    await look();
    await db.save(42, { price: 12_000 });
    await phone.del(names === 'both' ? ['old', 'new'].map(POLICIES.version.key) : POLICIES.version.key(owner));
    return look();
  },
  // 담기가 옛 키를 읽은 사이에 옮기기가 끝난다.
  async moveRace() {
    await phone.set(CART, JSON.stringify({ 1: 1 }));
    await addToEither('7', moveCart);
    return phone.hGetAll(NEW_CART);
  },
  // 만료가 있는 장바구니와 없는 장바구니를 옮긴 뒤, 새 키가 사라질 시각을 본다.
  async moveKeepsExpiry() {
    const results = [];
    for (const options of [{ EX: 3_600 }, {}]) {
      await phone.del(NEW_CART);
      await phone.set(CART, JSON.stringify({ 1: 1 }), options);
      const before = await phone.pExpireTime(CART);
      await moveCart();
      results.push([before === await phone.pExpireTime(NEW_CART), before > 0, await phone.exists(CART)]);
    }
    return results;
  },
  // 원고의 순서: 새 담기를 거절하고, 처리 중인 담기가 끝난 뒤 옮기고, 새 키만 쓰는 코드로 연다.
  async movePaused() {
    await phone.set(CART, JSON.stringify({ 1: 1 }));
    const gate = { open: true, running: new Set() };
    const add = (work) => {
      if (!gate.open) return Promise.resolve('거절');
      const running = work().finally(() => gate.running.delete(running));
      gate.running.add(running);
      return running;
    };
    const [arrived, resume] = [Promise.withResolvers(), Promise.withResolvers()];
    const inFlight = add(() => addToEither('7', async () => { arrived.resolve(); await resume.promise; }));
    await arrived.promise;
    gate.open = false;
    const refused = await add(() => addToEither('9'));
    const drained = Promise.all(gate.running).then(moveCart);
    resume.resolve();
    await Promise.all([inFlight, drained]);
    gate.open = true;
    await add(() => book.evaluate('상품 하나만 고치는 장바구니', { client: phone, userId: 'v2:user42', productId: 9 }, []));
    return { refused, cart: await phone.hGetAll(NEW_CART), old: await phone.exists(CART) };
  },
  async cartString() {
    await phone.set(CART, JSON.stringify({ 1: 1 }));
    await bothReadThenWrite(async (device) => JSON.parse(await device.get(CART)), (device, cart, id) => device.set(CART, JSON.stringify({ ...cart, [id]: 1 })));
    return JSON.parse(await phone.get(CART));
  },
  async cartHash() {
    await phone.hSet(CART, '1', '1');
    await bothReadThenWrite((device) => device.hGetAll(CART), (device, _, id) => device.hSet(CART, id, '1'));
    return phone.hGetAll(CART);
  },
  async sameField() {
    const [seenByPhone, seenByPc] = [await phone.hGet(CART, '7'), await pc.hGet(CART, '7')];
    await phone.hSet(CART, '7', Number(seenByPhone) + 1);
    await pc.hSet(CART, '7', Number(seenByPc) + 1);
    const overwritten = await phone.hGet(CART, '7');
    await phone.del(CART);
    await phone.hIncrBy(CART, '7', 1);
    await pc.hIncrBy(CART, '7', 1);
    return { overwritten, counted: await phone.hGet(CART, '7') };
  },
  // 원고의 장바구니 코드. 만료는 키에 걸리고, 필드를 고쳐도 다시 늘지 않는다.
  async cartCode() {
    await phone.hSet(CART, '7', '2');
    const { items } = await book.evaluate('상품 하나만 고치는 장바구니', { client: phone, userId: 'user42', productId: 7 }, ['items']);
    const ttl = await phone.ttl(CART);
    await phone.expire(CART, 100);
    await phone.hIncrBy(CART, '7', 1);
    return { items, ttl, afterEdit: await phone.ttl(CART) };
  },
  async cartTogether() {
    await phone.hSet(CART, '1', '1');
    const add = (client, productId) => book.evaluate('상품 하나만 고치는 장바구니', { client, userId: 'user42', productId }, []);
    await Promise.all([add(phone, '7'), add(pc, '9')]);
    return phone.hGetAll(CART);
  },
  // 점수가 같으면 넣은 순서와 상관없이 이름의 사전순이다.
  async ties() {
    await phone.zAdd('a', [{ score: 1, value: '9' }]);
    await phone.zAdd('a', [{ score: 1, value: '10' }]);
    await phone.zAdd('b', [{ score: 1, value: '10' }]);
    await phone.zAdd('b', [{ score: 1, value: '9' }]);
    return { a: await phone.zRange('a', 0, -1), b: await phone.zRange('b', 0, -1), reversed: await phone.zRange('a', 0, -1, { REV: true }) };
  },
  // 옛 코드와 새 코드가 번갈아 여덟 번 읽는다.
  async deploy(policy) {
    const db = createFakeDb({ 42: { price: 10_000 } });
    const results = [];
    for (let i = 0; i < 8; i += 1) results.push(await visit(db, POLICIES[policy], i % 2 ? 'new' : 'old'));
    const wrongBy = results.flatMap((shown, i) => (shown === 9_000 ? [] : [i % 2 ? '새 코드' : '옛 코드']));
    return { wrong: wrongBy.length, by: [...new Set(wrongBy)], reads: db.reads };
  },
  async readers() {
    const oldReadsNew = SHAPES.old.show(SHAPES.new.make({ price: 10_000 }));
    const newReadsOld = SHAPES.new.show(SHAPES.old.make({ price: 10_000 }));
    const { readProduct } = await book.evaluate('모양이 다르면 미스로 다루기', {}, ['readProduct']);
    const { keyOf } = await book.evaluate('키 이름에 모양의 버전 넣기', {}, ['keyOf']);
    const inputs = [null, '깨진 값', '{"price":10000}', '{"price":{"amount":10000}}', '{"price":{"amount":10000,"currency":"USD"}}', '{"price":{"amount":10000,"currency":"KRW"},"color":"red"}'];
    return { oldReadsNew: String(oldReadsNew), newReadsOld: String(newReadsOld), key: keyOf(42), read: inputs.map(readProduct) };
  },
  async wrongType() {
    await phone.set(CART, '{}');
    const { message } = await outcome(phone.hIncrBy(CART, '7', 1));
    const [type, kept] = [await phone.type(CART), await phone.get(CART)];
    await phone.hSet(NEW_CART, '7', '1');
    const overwrite = await phone.set(NEW_CART, '{}');
    return { message, type, kept, overwrite, after: await phone.type(NEW_CART) };
  },
  async fieldTtl() {
    await phone.hSet('stock:42', { seoul: '3', busan: '5' });
    const answer = await phone.sendCommand(['HEXPIRE', 'stock:42', '60', 'FIELDS', '1', 'seoul']);
    const left = await phone.sendCommand(['HTTL', 'stock:42', 'FIELDS', '2', 'seoul', 'busan']);
    return { answer: answer.map(Number), left: left.map(Number), key: await phone.ttl('stock:42'), version: (await infoOf(phone, 'server')).valkey_version };
  },
};
const [mode, ...args] = process.argv.slice(2);
report(await modes[mode](...args));
process.exit(0);
