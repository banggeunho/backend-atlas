// 락과 정산 장면. node scenes.mjs <장면>. 코드는 원고에서 읽고, DB는 같은 실험망의 PostgreSQL이다.
import { randomUUID } from 'node:crypto';
import pg from '../tx-common/node_modules/pg/lib/index.js';
import { connect, outcome, report, waitUntil } from '../redis-common/client.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/14-distributed-lock');
const client = await connect();
await client.flushAll();
const LOCK = 'lock:settle:2026-12-28';
const RELEASE = book.codeOf('내 락일 때만 지우기');
const lock = async () => {
  const { got, mine } = await book.evaluate('값과 만료를 함께 넣어 락 잡기', { client, randomUUID }, ['got', 'mine']);
  return got === 'OK' ? mine : null;
};
const release = (mine) => client.eval(RELEASE, { keys: [LOCK], arguments: [mine] });
const expire = async () => { await client.pExpire(LOCK, 1); await waitUntil(async () => !(await client.exists(LOCK)), '락의 만료'); };

const DAY = '2026-12-28';
const AMOUNT = 12_000_000;
const openDb = async () => {
  const db = new pg.Pool({ host: process.argv[3], user: 'postgres', max: 4 });
  await db.query(`DROP TABLE IF EXISTS settlements, payouts;
    CREATE TABLE settlements (day date PRIMARY KEY, version int NOT NULL DEFAULT 0, last_no int NOT NULL DEFAULT 0, next_no int NOT NULL DEFAULT 0, done_at timestamptz);
    CREATE TABLE payouts (seller_id int PRIMARY KEY, amount bigint NOT NULL);
    INSERT INTO settlements (day) VALUES ('${DAY}'); INSERT INTO payouts VALUES (7, 0)`);
  const transaction = async (work) => {
    const tx = await db.connect();
    try {
      await tx.query('BEGIN');
      const result = await work(tx);
      await tx.query('COMMIT');
      return result;
    } catch (error) {
      await tx.query('ROLLBACK');
      throw error;
    } finally {
      tx.release();
    }
  };
  const { claim } = await book.evaluate('끝나지 않은 정산만 맡기', { db }, ['claim']);
  const { save } = await book.evaluate('맡은 버전일 때만 저장하기', { transaction }, ['save']);
  // 원고의 확인이 없는 저장. 끝났다는 표시와 금액은 함께 남긴다.
  const add = (accepts = async () => true) => transaction(async (tx) => {
    if (!(await accepts(tx))) return;
    await tx.query('UPDATE settlements SET done_at = now()');
    const paid = await tx.query('UPDATE payouts SET amount = amount + $1 WHERE seller_id = 7', [AMOUNT]);
    if (paid.rowCount !== 1) throw new Error('지급 행이 하나가 아님');
  });
  const isDone = async () => (await db.query('SELECT done_at FROM settlements')).rows[0].done_at !== null;
  const amount = async () => Number((await db.query('SELECT amount FROM payouts')).rows[0].amount);
  return { db, claim, save, add, amount, isDone };
};

// 방법마다 일을 맡고(begin), 저장 직전에 확인하고(check), 저장한다(store).
const METHODS = {
  none: ({ add }) => ({ begin: () => true, check: () => true, store: () => add() }),
  checkLock: ({ add }) => ({ begin: () => true, check: async (_, mine) => await client.get(LOCK) === mine, store: () => add() }),
  number: ({ db, add }) => ({
    begin: async () => (await db.query('UPDATE settlements SET next_no = next_no + 1 RETURNING next_no')).rows[0].next_no,
    check: () => true,
    store: (no) => add(async (tx) => (await tx.query('UPDATE settlements SET last_no = $1 WHERE last_no < $1', [no])).rowCount === 1),
  }),
  claim: ({ claim, save }) => ({ begin: () => claim(DAY), check: () => true, store: (version) => save(DAY, version, AMOUNT) }),
};
// 정산 한 번. pause는 멈출 곳에서 부른다.
const settle = async ({ isDone, steps }, mine, pause = async () => {}) => {
  if (await isDone()) return;
  await pause('beforeWork');
  const right = await steps.begin();
  if (right === null || !(await steps.check(right, mine))) return;
  await pause('beforeSave');
  await steps.store(right);
};

const SCENES = {
  // A를 at에서 멈추고, 락이 만료된 뒤 B가 끝내고, A를 깨운다.
  async settle(name, at) {
    const shop = await openDb();
    const job = { isDone: shop.isDone, steps: METHODS[name](shop) };
    const [reached, wake] = [Promise.withResolvers(), Promise.withResolvers()];
    const a = await lock();
    const working = settle(job, a, async (point) => { if (point === at) { reached.resolve(); await wake.promise; } });
    await reached.promise;
    if (await lock()) throw new Error('A가 쥔 동안 또 잡힘');
    await expire();
    const b = await lock();
    await settle(job, b);
    await release(b);
    wake.resolve();
    await working;
    return { times: await shop.amount() / AMOUNT, released: await release(a) };
  },
  // 평소: A가 만료 전에 끝내고 락을 지운 뒤 B가 다시 시도한다.
  async usual(name) {
    const shop = await openDb();
    const job = { isDone: shop.isDone, steps: METHODS[name](shop) };
    for (const mine of [await lock(), null]) {
      const own = mine ?? await lock();
      await settle(job, own);
      if (await release(own) !== 1) throw new Error('자기 락을 지우지 못함');
    }
    return { times: await shop.amount() / AMOUNT };
  },
  // 두 서버가 락 없이 함께 맡고 저장한다. 순서는 DB에 맡긴다.
  async together(count) {
    const shop = await openDb();
    const results = await Promise.all(Array.from({ length: Number(count) }, async () => { const version = await shop.claim(DAY); return version === null ? null : shop.save(DAY, version, AMOUNT); }));
    return { times: await shop.amount() / AMOUNT, saved: results.filter((result) => result === true).length, again: await shop.claim(DAY) };
  },
  // 지급 예정액을 더하지 못하면 정산이 끝났다는 표시도 남지 않는다.
  async half(why) {
    const { db, claim, save } = await openDb();
    await db.query(why === 'refused' ? 'ALTER TABLE payouts ADD CHECK (amount < 100)' : 'DELETE FROM payouts');
    const { ok } = await outcome(save(DAY, await claim(DAY), AMOUNT));
    return { ok, done: (await db.query('SELECT done_at FROM settlements')).rows[0].done_at };
  },
  // 만료된 A가 락을 지운다. how는 DEL, 스크립트, DELEX다.
  async release(how) {
    const a = await lock();
    const ttl = await client.ttl(LOCK);
    await expire();
    const b = await lock();
    const drop = { del: () => client.del(LOCK), script: () => release(a), delex: () => client.sendCommand(['DELEX', LOCK, 'IFEQ', a]) }[how];
    const answer = Number(await drop());
    const third = await lock();
    const own = how === 'delex' ? Number(await client.sendCommand(['DELEX', LOCK, 'IFEQ', b])) : await release(b);
    return { ttl, answer, thirdGot: third !== null, own };
  },
  // 만료가 없는 락은 쥔 서버가 사라져도 남는다.
  async forever() {
    const holder = await connect();
    await holder.set(LOCK, 'a', { condition: 'NX' });
    holder.destroy();
    return { got: await lock(), ttl: await client.pTTL(LOCK) };
  },
  // 만료를 늘리는 타이머가 이벤트 루프와 함께 막힌다.
  async extend(blocked) {
    const mine = await lock();
    await client.pExpire(LOCK, 300);
    const answers = [];
    const timer = setInterval(async () => { answers.push(await client.eval("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], 300) end return 0", { keys: [LOCK], arguments: [mine] })); }, 100);
    const until = Date.now() + 1000;
    if (blocked === 'yes') while (Date.now() < until) { /* 이벤트 루프를 막는다 */ }
    else await waitUntil(() => Date.now() >= until, '1초');
    await waitUntil(() => answers.length > 0, '늘리기');
    clearInterval(timer);
    return { kept: answers.at(-1) === 1, alive: await client.exists(LOCK) === 1 };
  },
};
report(await SCENES[process.argv[2]](...process.argv.slice(4)));
process.exit(0);
