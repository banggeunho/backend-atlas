// 고친 코드로 다시 읽는 세 방법에서 금액, 메일, 읽는 동안의 화면을 본다. Node.js 컨테이너 안에서 돌린다: scenes.mjs <장면>
import pg from 'pg';
import { committedOf, createTopic, kafkaOf, offsetsOf, report, sleep, waitUntil } from '../kafka-common/client.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const TOPIC = 'order-events';
const STATES = ['주문 생성', '결제 완료', '배송 시작'];
const ORDERS = [900001, 900002, 900003];
const eventsOf = (orders) => STATES.flatMap((status, i) => orders.map((orderId) => ({ orderId, status, version: i + 1, price: 10_000, discount: 1_000 })));
const send = async (events, topic = TOPIC, timestamp) => {
  const producer = kafkaOf().producer({ kafkaJS: { idempotent: true } });
  await producer.connect();
  await producer.send({ topic, messages: events.map((event) => ({ key: String(event.orderId), value: JSON.stringify(event), ...(timestamp ? { timestamp: String(timestamp) } : {}) })) });
  await producer.disconnect();
};
const wrong = ({ price }) => price;
const fixed = ({ price, discount }) => price - discount;

const openDb = async () => { const db = new pg.Client(); await db.connect(); return db; };
const createView = (db, table) => db.query(`CREATE TABLE ${table} (order_id bigint PRIMARY KEY, status text, amount int)`);

const inTransaction = async (db, work) => {
  await db.query('BEGIN');
  await work();
  await db.query('COMMIT');
};
const isFirst = async (db, record, { orderId, version }) => {
  if (!record) return true;
  return (await db.query(`INSERT INTO ${record} VALUES ($1) ON CONFLICT DO NOTHING`, [`${orderId}/${version}`])).rowCount === 1;
};
// 메일 서비스 대신 보낸 것을 적는다. 어느 그룹이 보내든 여기에 쌓인다.
const sent = [];
const sendMail = ({ orderId }) => { sent.push(orderId); };
const mailsSince = (from) => sent.slice(from).filter((orderId) => ORDERS.includes(orderId)).length;

// 화면 테이블이 있으면 고치고, 맡았으면 메일도 보내는 그룹. watch는 이 그룹이 고칠 때마다 화면을 들여다본다.
const startGroup = async ({ group, table, amountOf, mail, record, watch = () => {} }) => {
  const db = await openDb();
  const save = (event) => inTransaction(db, async () => {
    if (!await isFirst(db, record, event)) return;
    await db.query(`INSERT INTO ${table} VALUES ($1, $2, $3) ON CONFLICT (order_id) DO UPDATE SET status = EXCLUDED.status, amount = EXCLUDED.amount`, [event.orderId, event.status, amountOf(event)]);
    if (mail) sendMail(event);
  });
  const consumer = kafkaOf().consumer({ kafkaJS: { groupId: group, fromBeginning: true, autoCommitInterval: 200, sessionTimeout: 6000, heartbeatInterval: 300 } });
  await consumer.connect();
  await consumer.subscribe({ topic: TOPIC });
  await consumer.run({
    eachMessage: async ({ message }) => {
      const event = JSON.parse(message.value);
      if (table) await save(event);
      else sendMail(event);
      await watch();
    },
  });
  const caughtUp = () => waitUntil(async () => (await committedOf(group, TOPIC))[0] === (await offsetsOf(TOPIC))[0].high, `${group}이 따라잡음`);
  return { caughtUp, close: async () => { await consumer.disconnect(); await db.end(); } };
};
const toStart = async (group) => {
  const admin = kafkaOf('kafkajs').admin();
  await admin.connect();
  await admin.setOffsets({ groupId: group, topic: TOPIC, partitions: [{ partition: 0, offset: '0' }] });
  await admin.disconnect();
};
const amounts = async (db, table) => (await db.query(`SELECT DISTINCT amount FROM ${table}`)).rows.map(({ amount }) => amount);
const watcher = (db, view) => {
  // 주문마다 가장 멀리 간 상태를 적어, 그보다 앞의 상태가 보이면 과거로 돌아간 것으로 센다.
  const [furthest, wentBack] = [new Map(), new Set()];
  const look = ({ order_id: id, status }) => {
    const step = STATES.indexOf(status);
    if (step < (furthest.get(id) ?? 0)) wentBack.add(id);
    furthest.set(id, Math.max(step, furthest.get(id) ?? 0));
  };
  const watch = async () => { (await db.query(`SELECT order_id, status FROM ${view}`)).rows.forEach(look); };
  return { wentBack, watch };
};

// 틀린 코드로 끝까지 처리한 뒤, 고친 코드로 같은 그룹을 되돌린다.
const rewind = async (db, name, record) => {
  const table = `view_${name}`;
  await createView(db, table);
  if (record) await db.query(`CREATE TABLE ${record} (id text PRIMARY KEY)`);
  const first = await startGroup({ group: name, table, amountOf: wrong, mail: true, record });
  await first.caughtUp();
  await first.close();
  await toStart(name);
  const from = sent.length;
  const { wentBack, watch } = watcher(db, table);
  await watch();
  const again = await startGroup({ group: name, table, amountOf: fixed, mail: true, record, watch });
  await sleep(500);
  await again.caughtUp();
  await again.close();
  return { amounts: await amounts(db, table), mails: mailsSince(from), back: wentBack.size };
};
const fresh = async (db) => {
  const switchView = openChapter('kafka/13-replay').codeOf('화면이 보는 테이블을 한 번에 바꾸기');
  await createView(db, 'order_views_v1');
  await createView(db, 'order_views_v2');
  await db.query('CREATE VIEW order_views AS SELECT order_id, status, amount FROM order_views_v1');
  await db.query('CREATE TABLE processed_v1 (id text PRIMARY KEY); CREATE TABLE processed_v2 (id text PRIMARY KEY)');
  const options = { group: 'v1', table: 'order_views_v1', amountOf: wrong, record: 'processed_v1' };
  const mail = await startGroup({ group: 'mail' });
  const old = await startGroup(options);
  await Promise.all([mail, old].map(({ caughtUp }) => caughtUp()));
  const from = sent.length;
  const { wentBack, watch } = watcher(db, 'order_views');
  await watch();
  const next = await startGroup({ group: 'v2', table: 'order_views_v2', amountOf: fixed, record: 'processed_v2', watch });
  await send(eventsOf([900004]));
  await old.caughtUp();
  await watch();
  // 옛 그룹의 쓰기를 멈추고, 새 그룹이 그 위치까지 온 것을 본 뒤에 바꾼다.
  await old.close();
  const reached = (await committedOf('v1', TOPIC))[0];
  await waitUntil(async () => (await committedOf('v2', TOPIC))[0] >= reached, '새 그룹이 옛 그룹의 위치까지 옴');
  await db.query(switchView);
  await watch();
  const kept = await startGroup(options);
  await send(eventsOf([900005]));
  await Promise.all([kept, next, mail].map(({ caughtUp }) => caughtUp()));
  const shown = (await db.query('SELECT order_id FROM order_views ORDER BY order_id')).rows.map(({ order_id: id }) => Number(id));
  await Promise.all([kept, next, mail].map(({ close }) => close()));
  return { amounts: await amounts(db, 'order_views'), mails: mailsSince(from), back: wentBack.size, shown };
};
// 새 그룹과 새 테이블이라도 옛 처리 기록을 함께 쓰면 몇 줄이 생기는지 본다.
const sharedRecord = async (db) => {
  await createView(db, 'view_shared');
  const next = await startGroup({ group: 'shared', table: 'view_shared', amountOf: fixed, record: 'processed_v1' });
  await next.caughtUp();
  await next.close();
  return (await db.query('SELECT order_id FROM view_shared')).rowCount;
};

const scenes = {
  replay: async () => {
    const db = await openDb();
    await createTopic(TOPIC);
    await send(eventsOf(ORDERS));
    const same = await rewind(db, 'same');
    const recorded = await rewind(db, 'recorded', 'processed');
    return { same, recorded, fresh: await fresh(db), sharedRows: await sharedRecord(db) };
  },
  // 시각으로 되돌리기: 한국 시각 12월 1일 0시의 앞뒤에 하나씩 놓는다. 그룹은 끝까지 읽었다.
  seed: async () => {
    const midnight = Date.parse('2026-12-01T00:00:00+09:00');
    await createTopic(TOPIC, { config: { 'retention.ms': -1 } });
    for (const at of [midnight - 60_000, midnight + 60_000, midnight + 10 * 3_600_000]) await send(eventsOf([900001]).slice(0, 1), TOPIC, at);
    const consumer = kafkaOf().consumer({ kafkaJS: { groupId: 'order-view', fromBeginning: true, autoCommitInterval: 200 } });
    await consumer.connect();
    await consumer.subscribe({ topic: TOPIC });
    await consumer.run({ eachMessage: async () => {} });
    await waitUntil(async () => (await committedOf('order-view', TOPIC))[0] === 3, '끝까지 읽음');
    // 호스트가 도는 그룹의 위치를 되돌려 본다.
    await sleep(Number(process.argv[3] ?? 0));
    await consumer.disconnect();
    return { committed: (await committedOf('order-view', TOPIC))[0] };
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
