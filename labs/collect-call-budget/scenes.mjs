// 컨테이너 안에서 장면 하나를 돌리고, 판매처가 센 수를 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startVendor, windowLimit } from '../collect-common/vendor.mjs';
import { named } from '../dtx-common/databases.mjs';
import { report, session, sleep } from '../tx-common/session.mjs';

const book = openChapter('data-collection/02-call-budget');
const sql = named(book.codeOf('차례를 얻고, 429면 모두 멈추기'));
const { waitOf } = await book.evaluate('얼마나 쉬어야 하는지 읽기', {}, ['waitOf']);
const TABLE = book.codeOf('한도를 적어 두는 표');
const RUN = 10_000;

const open = async () => {
  const db = await session('admin');
  await db.rows(`DROP TABLE IF EXISTS call_limit; ${TABLE}`);
  return db;
};
const call = (vendor, use) => fetch(`${vendor.url}/items`, { headers: { 'x-use': use } });

// 저마다 1초에 10번을 지킨다고 믿는 워커.
const ownPace = async (vendor, use, every, until) => {
  while (Date.now() < until()) {
    const next = Date.now() + every;
    await call(vendor, use);
    await sleep(Math.max(0, next - Date.now()));
  }
};
const takeTurn = async (db, use) => {
  while ((await db.run(sql.takeTurn, ['가', use])).count === 0) {
    const { ms } = await db.one(sql.readWait, ['가', use]);
    await sleep(Math.max(1, Math.ceil(Number(ms))));
  }
};
const sharedPace = async (vendor, use, until, onLimit) => {
  const db = await session(use);
  while (Date.now() < until()) {
    await takeTurn(db, use);
    if (Date.now() >= until()) break;
    const response = await call(vendor, use);
    if (response.status === 429) await onLimit(db, response);
  }
  await db.end();
};
const theirNow = (response) => Date.parse(response.headers.get('date') ?? '') || Date.now();
const restOf = (response) => waitOf(response.headers.get('retry-after'), theirNow(response));
const pauseAll = (db, response) => db.rows(sql.pauseAll, ['가', restOf(response)]);

const perSecond = (log) => {
  const start = log[0].at;
  const counts = {};
  for (const { at } of log) counts[Math.floor((at - start) / 1000)] = (counts[Math.floor((at - start) / 1000)] ?? 0) + 1;
  return Math.max(...Object.values(counts));
};
const summary = ({ log }) => {
  const orders = log.filter((entry) => entry.use === 'order');
  return { most: perSecond(log), refused: log.filter((e) => e.status === 429).length, orders: orders.length, ordersOk: orders.filter((e) => e.status === 200).length };
};

const budget = async (workers, shared) => {
  const admin = await open();
  const vendor = await startVendor({ allow: windowLimit(10) });
  const start = Date.now();
  const until = () => start + RUN;
  const crowd = Array.from({ length: Number(workers) }, () => (shared === 'shared'
    ? sharedPace(vendor, 'collect', until, pauseAll) : ownPace(vendor, 'collect', 100, until)));
  // 주문 확인은 1초에 한 번씩, 창 안의 자리를 0.1초씩 옮겨 가며 온다.
  const order = (async () => {
    const db = await session('order');
    for (let i = 0; i < 10; i += 1) {
      await sleep(Math.max(0, start + i * 1100 + 50 - Date.now()));
      if (shared === 'shared') await takeTurn(db, 'order');
      await call(vendor, 'order');
    }
    await db.end();
  })();
  await Promise.all([...crowd, order]);
  const result = summary(vendor);
  await vendor.stop();
  await admin.end();
  return result;
};

// 판매처가 2초 쉬라고 한 동안, 멈추라는 말을 들은 뒤에 몇 번이나 더 보냈나.
const paused = async (everyone) => {
  const admin = await open();
  let until = 0;
  const vendor = await startVendor({ retryAfter: (at) => String(Math.max(1, Math.ceil((at - Date.now()) / 1000))) });
  const end = Date.now() + 5000;
  const alone = async (_db, response) => sleep(restOf(response));
  const crowd = Array.from({ length: 4 }, () => sharedPace(vendor, 'collect', () => end, everyone === 'all' ? pauseAll : alone));
  await sleep(1500);
  until = vendor.pause(2000);
  await Promise.all(crowd);
  const refused = vendor.log.filter((e) => e.status === 429);
  await vendor.stop();
  await admin.end();
  return { refused: refused.length, after: vendor.log.filter((e) => e.at >= until && e.status === 200).length };
};

// 차례를 얻은 워커가 요청하지 않고 끝나면 그 차례만 버려진다.
const lostTurn = async () => {
  const db = await open();
  const first = (await db.run(sql.takeTurn, ['가', 'order'])).count;
  const second = (await db.run(sql.takeTurn, ['가', 'order'])).count;
  await sleep(550);
  const third = (await db.run(sql.takeTurn, ['가', 'order'])).count;
  await db.end();
  return [first, second, third];
};

// 여럿이 같은 순간에 차례를 청해도 하나만 얻는다.
const together = async () => {
  const admin = await open();
  const crowd = await Promise.all(Array.from({ length: 8 }, (_, i) => session(`w${i}`)));
  const got = await Promise.all(crowd.map((db) => db.run(sql.takeTurn, ['가', 'collect'])));
  await Promise.all([admin, ...crowd].map((db) => db.end()));
  return got.reduce((sum, { count }) => sum + count, 0);
};

const scenes = { budget, paused, lostTurn, together };
const [name, ...args] = process.argv.slice(2);
report(await scenes[name](...args));
