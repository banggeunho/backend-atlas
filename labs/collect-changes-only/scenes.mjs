// 신호를 합치는 표를 PostgreSQL에서 돌리고, 조건부 요청을 가짜 판매처에 보낸다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startVendor } from '../collect-common/vendor.mjs';
import { inTransaction, named } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('data-collection/04-changes-only');
const sql = named(book.codeOf('신호를 합치고 읽은 번호까지만 끝내기'));
const db = await session('admin');
await db.rows(`CREATE TABLE IF NOT EXISTS recheck (product_id int PRIMARY KEY, asked int NOT NULL DEFAULT 1, done int NOT NULL DEFAULT 0,
  turn int NOT NULL DEFAULT 0, next_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS product (id int PRIMARY KEY, price int NOT NULL)`);
const reset = () => db.rows('TRUNCATE recheck, product; INSERT INTO product VALUES (7031, 21000)');
const signal = () => db.rows(sql.signal, [7031]);
const save = (price) => db.rows('INSERT INTO product VALUES (7031, $1) ON CONFLICT (id) DO UPDATE SET price = excluded.price', [price]);
const saved = async () => (await db.one('SELECT price FROM product')).price;

// 신호 셋이 온 뒤 처음 묻고, 답을 읽은 직후에 값이 바뀌며 신호 둘이 더 온다.
const story = () => {
  let [price, calls] = [21500, 0];
  const ask = async (onSignal) => {
    calls += 1;
    const seen = price;
    if (calls === 1) {
      price = 22000;
      await onSignal();
      await onSignal();
    }
    return seen;
  };
  return { ask, result: async () => ({ calls, right: await saved() === price }) };
};
const everySignal = async () => {
  await reset();
  const vendor = story();
  let waiting = 3;
  while (waiting) {
    const price = await vendor.ask(async () => { waiting += 1; });
    await save(price);
    waiting -= 1;
  }
  return vendor.result();
};
const clearAfter = async () => {
  await reset();
  const vendor = story();
  for (let i = 0; i < 3; i += 1) await signal();
  while ((await db.run('SELECT FROM recheck')).count) {
    await save(await vendor.ask(signal));
    await db.rows('DELETE FROM recheck WHERE product_id = 7031');
  }
  return vendor.result();
};
const finish = ({ product_id, asked, turn }, price) => inTransaction(db, async () => {
  const { count } = await db.run(sql.finish, [product_id, asked, turn]);
  if (count === 1) await save(price);
  return count;
});
const byNumber = async () => {
  await reset();
  const vendor = story();
  for (let i = 0; i < 3; i += 1) await signal();
  for (let job = await db.one(sql.take); job; job = await db.one(sql.take)) await finish(job, await vendor.ask(signal));
  return vendor.result();
};
// 첫 워커가 오래 걸리는 동안 둘째가 맡아 새 값을 저장한다. 첫 워커가 꺼진 경우도 같은 길로 이어진다.
const lateWorker = async () => {
  await reset();
  await signal();
  const first = await db.one(sql.take);
  const hidden = await db.one(sql.take);
  await db.rows('UPDATE recheck SET next_at = clock_timestamp()');
  const second = await db.one(sql.take);
  const counts = [await finish(second, 22000), await finish(first, 21500)];
  return { hidden: hidden ?? null, counts, price: await saved() };
};

const conditional = async () => {
  let [etag, body] = ['"a"', { price: 21000 }];
  const vendor = await startVendor({
    answer: (request) => (request.headers['if-none-match'] === etag ? { status: 304, headers: { etag } } : { headers: { etag }, body }),
  });
  const { ask } = await book.evaluate('지난번과 다를 때만 받기', { fetch }, ['ask']);
  const first = await ask(vendor.url, null);
  const same = await ask(vendor.url, first);
  const onlyTag = await ask(vendor.url, { etag, body: null });
  [etag, body] = ['"b"', { price: 22000 }];
  const changed = await ask(vendor.url, same);
  const statuses = vendor.log.map((entry) => entry.status);
  await vendor.stop();
  return { statuses, flags: [first, same, onlyTag, changed].map((one) => one.changed), kept: same.body, onlyTag: onlyTag.body, changed: changed.body };
};

const scenes = { signals: async () => [await everySignal(), await clearAfter(), await byNumber()], lateWorker, conditional };
const result = await scenes[process.argv[2]]();
await db.end();
report(result);
