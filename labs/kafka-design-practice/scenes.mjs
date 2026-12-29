// 주문 DB의 outbox에서 네 그룹까지 이어, 같은 고장 위에서 설계 셋을 견준다. Node.js 컨테이너 안에서 돌린다.
import { isDeepStrictEqual } from 'node:util';
import pg from 'pg';
import { committedOf, createTopic, kafkaOf, offsetsOf, report, sleep, waitUntil } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const ORDERS = 30;
const RESENT = 20; // 발행기가 두 번 보내는 이벤트의 수
const PRICE = 1000;
const db = new pg.Client();
await db.connect();
await db.query(`CREATE TABLE outbox (id bigserial PRIMARY KEY, order_id int, type text, version int, sent boolean DEFAULT false);
  CREATE TABLE stock (design text PRIMARY KEY, count int); CREATE TABLE sales (design text PRIMARY KEY, total int);
  CREATE TABLE views (design text, order_id int, version int, PRIMARY KEY (design, order_id));
  CREATE TABLE processed (design text, work text, event_id bigint, PRIMARY KEY (design, work, event_id))`);
for (let order = 1; order <= ORDERS; order += 1) await db.query("INSERT INTO outbox (order_id, type, version) VALUES ($1, '생성', 1), ($1, '결제', 2)", [order]);

const topic = 'order-events';
await createTopic(topic, { partitions: 12 });
// 보낸 뒤 표시하기 전에 한 번 멈추는 발행기. 새로 시작하면 표시하지 못한 것을 처음부터 또 보낸다.
const relay = async (mayStop) => {
  const producer = kafkaOf().producer({ kafkaJS: { idempotent: true } });
  await producer.connect();
  const batch = async (limit) => (await db.query('SELECT * FROM outbox WHERE NOT sent ORDER BY id LIMIT $1', [limit])).rows;
  const publish = async (rows) => { for (const row of rows) await producer.send({ topic, messages: [{ key: String(row.order_id), value: JSON.stringify(row) }] }); };
  if (mayStop) await publish(await batch(RESENT));
  for (let rows = mayStop ? [] : await batch(RESENT); rows.length; rows = await batch(RESENT)) {
    await publish(rows);
    await db.query('UPDATE outbox SET sent = true WHERE id = ANY($1)', [rows.map(({ id }) => id)]);
  }
  await producer.disconnect();
};
await relay(true);
await relay(false);
const TOTAL = ORDERS * 2 + RESENT;

// 핸들러는 디자인마다 다른 표를 쓴다. guard는 받는 쪽의 중복·순서 대책이다.
const handlersOf = async (design, guard) => {
  const mails = new Map();
  const seen = { regressed: 0, letters: {}, errors: 0 };
  await db.query('INSERT INTO stock VALUES ($1, 100)', [design]);
  await db.query('INSERT INTO sales VALUES ($1, 0)', [design]);
  const once = async (work, id, change) => {
    if (!guard) return change();
    await db.query('BEGIN');
    const { rowCount } = await db.query('INSERT INTO processed VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [design, work, id]);
    if (rowCount) await change();
    return db.query('COMMIT');
  };
  const versionOf = async (order) => (await db.query('SELECT version FROM views WHERE design = $1 AND order_id = $2', [design, order])).rows[0]?.version ?? 0;
  return {
    seen,
    stock: { crashOn: '생성', takes: ({ type }) => type === '생성', handle: ({ id }) => once('재고', id, () => db.query('UPDATE stock SET count = count - 1 WHERE design = $1', [design])) },
    sales: { crashOn: '결제', takes: ({ type }) => type === '결제', handle: ({ id }) => once('정산', id, () => db.query('UPDATE sales SET total = total + $2 WHERE design = $1', [design, PRICE])) },
    mail: { crashOn: '결제', takes: ({ type }) => type === '결제', handle: async ({ id, order_id: order }) => {
      if (guard && mails.has(id)) return;
      mails.set(id, true);
      seen.letters[order] = (seen.letters[order] ?? 0) + 1;
    } },
    view: { crashOn: '결제', takes: () => true, handle: async ({ order_id: order, version }) => {
      const before = await versionOf(order);
      await db.query(`INSERT INTO views VALUES ($1, $2, $3) ON CONFLICT (design, order_id) DO UPDATE SET version = EXCLUDED.version ${guard ? 'WHERE views.version < EXCLUDED.version' : ''}`, [design, order, version]);
      if (await versionOf(order) < before) seen.regressed += 1;
    } },
  };
};

// 맡은 종류의 이벤트를 하나 다루다 꺼지고, 다시 켜져 끝까지 읽는다.
const readAs = async (groupId, { crashOn, takes, handle }, commitFirst, seen) => {
  let [crashed, handled] = [false, 0];
  const session = async (mayCrash) => {
    let down = false;
    const consumer = kafkaOf().consumer({ kafkaJS: { groupId, fromBeginning: true, autoCommit: false }, 'group.protocol': 'consumer' });
    await consumer.connect();
    await consumer.subscribe({ topic });
    await consumer.run({ eachMessage: async ({ partition, message }) => {
      if (down) return;
      const event = JSON.parse(message.value);
      const commit = () => consumer.commitOffsets([{ topic, partition, offset: String(Number(message.offset) + 1) }]);
      const crashes = mayCrash && event.type === crashOn && event.id > RESENT;
      if (commitFirst) await commit();
      if (crashes && commitFirst) { down = true; return; }
      if (takes(event)) await handle(event).catch((error) => { seen.errors += 1; throw error; });
      if (crashes) { down = true; return; }
      if (!commitFirst) await commit();
      handled += 1;
    } });
    await waitUntil(() => down || handled >= TOTAL - (crashed && commitFirst ? 1 : 0), `${groupId}가 읽음`);
    await sleep(200);
    await consumer.disconnect();
    crashed = down;
  };
  await session(true);
  await session(false);
  const [ends, committed] = [await offsetsOf(topic), await committedOf(groupId, topic)];
  return Object.entries(ends).reduce((sum, [partition, { high }]) => sum + high - (committed[partition] ?? 0), 0);
};

const designs = { base: [true, false], early: [true, true], naive: [false, false] };
const results = {};
for (const [design, [guard, commitFirst]] of Object.entries(designs)) {
  const handlers = await handlersOf(design, guard);
  let lag = 0;
  for (const work of ['stock', 'view', 'sales', 'mail']) lag += await readAs(`${design}-${work}`, handlers[work], commitFirst, handlers.seen);
  const letters = Array.from({ length: ORDERS }, (_, i) => handlers.seen.letters[i + 1] ?? 0);
  const one = async (sql) => (await db.query(sql, [design])).rows[0].n;
  results[design] = {
    stock: Number(await one('SELECT 100 - count AS n FROM stock WHERE design = $1')) - ORDERS,
    sales: Number(await one('SELECT total AS n FROM sales WHERE design = $1')) / PRICE - ORDERS,
    stale: Number(await one('SELECT count(*) AS n FROM views WHERE design = $1 AND version < 2')),
    regressed: handlers.seen.regressed, letters: [Math.min(...letters), Math.max(...letters)], lag, errors: handlers.seen.errors,
  };
}

// 원고의 시험 도우미로 핸들러마다 두 번 받기와 거꾸로 받기를 본다. 한 번 돌릴 때마다 빈 상태에서 시작한다.
const { survives } = await openChapter('kafka/18-design-practice').evaluate('핸들러마다 두 번, 거꾸로 넣어 보기', { isDeepStrictEqual }, ['survives']);
const events = [{ id: 901, order_id: 901, type: '생성', version: 1 }, { id: 902, order_id: 901, type: '결제', version: 2 }];
const rowsOf = (sql) => async (design) => (await db.query(sql, [design])).rows;
const readers = {
  stock: rowsOf('SELECT count FROM stock WHERE design = $1'),
  view: rowsOf('SELECT version FROM views WHERE design = $1'),
  sales: rowsOf('SELECT total FROM sales WHERE design = $1'),
  mail: async (design, seen) => ({ ...seen.letters }),
};
let runs = 0;
const runOf = (work, guard) => async (list) => {
  const design = `check-${runs += 1}`;
  const handlers = await handlersOf(design, guard);
  for (const event of list.filter(handlers[work].takes)) await handlers[work].handle(event);
  return readers[work](design, handlers.seen);
};
const checks = {};
for (const guard of [true, false]) {
  checks[guard] = {};
  for (const work of Object.keys(readers)) checks[guard][work] = await survives(runOf(work, guard), events);
}
report({ results, checks });
process.exit(0);
