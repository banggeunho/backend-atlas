// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다. 설계에서 하나씩 빼고 같은 고장을 낸다.
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { inTransaction, named, openDatabases, Stopped, untilStopped } from '../dtx-common/databases.mjs';
import { askCharge, lookUp, startPsp } from '../dtx-common/psp.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/15-design-practice');
const sql = named(book.codeOf('다음 주문을 가져가고 단계 바꾸기'));
const ORDERS = 200;
const STOCK = 1000;
const POINTS = 10_000_000;
const PLACES = ['after:hold', 'after:charge', 'after:confirm', 'after:undo', 'before:charge', 'before:ship'];

// 주문마다 고장을 정해 둔다. 설계를 바꿔도 같은 고장이 난다.
const planOf = (id) => ({
  crash: id % 3 === 0 ? PLACES[(id / 3) % PLACES.length] : null,
  psp: { 1: 'loseReply', 4: 'loseRequest' }[id % 7] ?? null,
  declined: id % 11 === 0,
  pointLost: id % 13 === 5,
});

const FULL = { oneKey: true, pointNumber: true, sweeper: true, stopOld: true };
const HOUR = 3_600_000;
const open = async (design, { points = POINTS, stock = STOCK, psp = {} } = {}) => {
  const dbs = await openDatabases({
    shop_db: `${book.codeOf('주문과 단계를 적는 표')}
      CREATE TABLE stock (quantity int NOT NULL); CREATE TABLE shipment (order_id bigint NOT NULL); CREATE TABLE paid_notice (psp_id text PRIMARY KEY, order_id bigint NOT NULL, amount int NOT NULL);
      INSERT INTO stock VALUES (${stock});`,
    point_db: `CREATE TABLE balance (points int NOT NULL); CREATE TABLE point_move (no int GENERATED ALWAYS AS IDENTITY, order_id bigint NOT NULL, amount int NOT NULL, state text NOT NULL);
      ${design.pointNumber ? 'CREATE UNIQUE INDEX ON point_move (order_id);' : ''} INSERT INTO balance VALUES (${points});`,
  });
  return { ...dbs, psp: await startPsp(psp) };
};

class Refused extends Error {}
const refusable = async (work) => {
  try { return await work(); } catch (error) { if (error instanceof Refused) return false; throw error; }
};
// 잔액이 모자라면 예약한 행까지 되돌린다. 풀기가 먼저 온 번호는 다시 잡지 못한다.
const pointServer = (db) => ({
  hold: (o) => refusable(() => inTransaction(db, async () => {
    const saved = await db.run(`INSERT INTO point_move (order_id, amount, state) VALUES ($1, $2, 'held') ON CONFLICT DO NOTHING`, [o.id, o.points]);
    if (!saved.count) return (await db.one('SELECT state FROM point_move WHERE order_id = $1', [o.id])).state !== 'released';
    if (!(await db.run('UPDATE balance SET points = points - $1 WHERE points >= $1', [o.points])).count) throw new Refused();
    return true;
  })),
  async confirm(o) {
    await db.rows(`UPDATE point_move SET state = 'confirmed' WHERE order_id = $1 AND state = 'held'`, [o.id]);
    return (await db.one(`SELECT count(*)::int AS n FROM point_move WHERE order_id = $1 AND state = 'confirmed'`, [o.id])).n > 0;
  },
  release: (o) => inTransaction(db, async () => {
    await db.rows(`INSERT INTO point_move (order_id, amount, state) VALUES ($1, $2, 'released') ON CONFLICT DO NOTHING`, [o.id, o.points]);
    for (const { amount } of await db.rows(`UPDATE point_move SET state = 'released' WHERE order_id = $1 AND state = 'held' RETURNING amount`, [o.id])) await db.rows('UPDATE balance SET points = points + $1', [amount]);
  }),
});

// 재고가 모자라면 주문도 저장하지 않는다.
const place = (db, id) => refusable(() => inTransaction(db, async () => {
  await db.rows('INSERT INTO orders (id, points, card) VALUES ($1, 3000, 45000)', [id]);
  if (!(await db.run('UPDATE stock SET quantity = quantity - 1 WHERE quantity >= 1')).count) throw new Refused();
  return true;
}));

const shop = async ({ shop_db: db, point_db: points, psp }, design) => {
  const server = pointServer(points);
  const crashed = new Set();
  const hurt = new Set();
  let calls = 0;
  const maybeCrash = (id, here) => {
    if (planOf(id).crash !== here || crashed.has(id)) return;
    crashed.add(id);
    throw new Stopped(here);
  };
  const charge = async (o) => {
    const fault = planOf(o.id).psp;
    if (fault && !hurt.has(o.id)) { hurt.add(o.id); psp[fault](); }
    return askCharge(psp.url, design.oneKey ? `order-${o.id}` : `call-${calls += 1}`, { orderId: Number(o.id), amount: o.card }, 5000);
  };
  const asked = new Set();
  const holdPoints = async (o) => {
    const held = await server.hold(o);
    if (!planOf(Number(o.id)).pointLost || asked.has(o.id)) return held;
    asked.add(o.id);
    return null;
  };
  const isOld = (o) => design.stopOld && Date.now() - new Date(o.entered_at).getTime() >= 20 * HOUR;
  const askOnly = async (o) => {
    const { status, body } = await lookUp(psp.url, o.id);
    const valid = status === 200 ? body.filter((payment) => payment.status === 'paid') : [];
    return valid.length === 1 && valid[0].amount === o.card ? { status: 200 } : null;
  };
  const { WORK } = await evaluate(book.codeOf('단계마다 할 일'), { holdPoints, isOld, lookUp: askOnly, charge, confirmPoints: server.confirm }, ['WORK']);
  const move = async (o, to) => (await db.rows(sql.moveStage, [o.id, o.stage, to]))[0];
  const LAST = {
    ship: (o) => inTransaction(db, async () => { if (await move(o, 'done')) await db.rows('INSERT INTO shipment VALUES ($1)', [o.id]); }),
    async undo(o) {
      await server.release(o);
      maybeCrash(Number(o.id), 'after:undo');
      await inTransaction(db, async () => { if (await move(o, 'refused')) await db.rows('UPDATE stock SET quantity = quantity + 1'); });
    },
  };
  // 단계 하나를 한다. 단계를 바꾼 작업자만 다음 주문을 돌려받는다.
  const one = async (o) => {
    const id = Number(o.id);
    maybeCrash(id, `before:${o.stage}`);
    if (LAST[o.stage]) { await LAST[o.stage](o); return null; }
    const to = await WORK[o.stage](o);
    maybeCrash(id, `after:${o.stage}`);
    if (!to) return null;
    return move(o, to);
  };
  const follow = (order) => untilStopped(async () => { for (let o = order; o; o = await one(o)); });
  const sweep = async () => { for (let [o] = await db.rows(sql.takeNext); o; [o] = await db.rows(sql.takeNext)) await follow(o); };
  return { follow, sweep, later: () => db.rows(`UPDATE orders SET next_at = next_at - interval '2 min'`) };
};

const byOrder = (rows) => Object.fromEntries(rows.map((row) => [row.order_id, row]));
// 고객이 처음 낸 주문서만 기준으로 삼는다. 거절된 주문은 아무것도 남지 않아야 한다.
const inspect = async ({ shop_db: db, point_db: points, psp }) => {
  const orders = await db.rows('SELECT * FROM orders ORDER BY id');
  const notices = byOrder(await db.rows('SELECT order_id, sum(amount)::int AS amount FROM paid_notice GROUP BY order_id'));
  const moves = byOrder(await points.rows(`SELECT order_id, sum(amount)::int AS amount, bool_and(state = 'confirmed') AS confirmed FROM point_move WHERE state <> 'released' GROUP BY order_id`));
  const shipments = byOrder(await db.rows('SELECT order_id, count(*)::int AS n FROM shipment GROUP BY order_id'));
  const open = orders.filter((o) => !['done', 'refused'].includes(o.stage));
  const wrong = orders.filter((o) => !open.includes(o)).filter((o) => {
    const yes = o.stage === 'done';
    return psp.chargedTo(Number(o.id)) !== (yes ? 45000 : 0) || (moves[o.id]?.amount ?? 0) !== (yes ? 3000 : 0) || (yes && !moves[o.id].confirmed) || yes === planOf(Number(o.id)).declined || (shipments[o.id]?.n ?? 0) !== (yes ? 1 : 0);
  });
  const balance = (await points.one('SELECT points FROM balance')).points;
  const used = Object.values(moves).reduce((sum, row) => sum + row.amount, 0);
  const differ = orders.filter((o) => (notices[o.id]?.amount ?? 0) !== psp.chargedTo(Number(o.id))).length + (balance + used === POINTS ? 0 : 1);
  const { quantity } = await db.one('SELECT quantity FROM stock');
  return { counts: [differ, wrong.length, open.length], refused: orders.filter((o) => o.stage === 'refused').length, stockRight: quantity === STOCK - orders.filter((o) => o.stage !== 'refused').length, orders: orders.length };
};

const run = async (design) => {
  const world = await open(design);
  const { shop_db: db, psp } = world;
  for (let id = 1; id <= ORDERS; id += 1) if (planOf(id).declined) psp.decline(id);
  const { follow, sweep, later } = await shop(world, design);
  for (let id = 1; id <= ORDERS; id += 1) {
    await place(db, id);
    await follow(await db.one(`UPDATE orders SET next_at = now() + interval '1 min' WHERE id = $1 RETURNING *`, [id]));
  }
  for (let round = 0; design.sweeper && round < 5; round += 1) { await later(); await sweep(); }
  // 결제사의 알림은 모두 와서 우리 기록에 적힌다.
  for (const payment of psp.payments) await db.rows('INSERT INTO paid_notice VALUES ($1, $2, $3)', [payment.id, payment.orderId, payment.amount]);
  const result = await inspect(world);
  psp.close();
  await world.shop_db.end();
  await world.point_db.end();
  return result;
};

const scenes = {
  async designs() {
    const rows = [];
    for (const without of [{}, { oneKey: false }, { pointNumber: false }, { sweeper: false }]) rows.push(await run({ ...FULL, ...without }));
    return rows;
  },
  // 재고나 포인트가 모자라면 결제하지 않고, 잡아 둔 포인트가 사라졌으면 발송하지 않는다.
  async limits() {
    const world = await open(FULL, { points: 3000, stock: 2 });
    const db = world.shop_db;
    const { sweep, later } = await shop(world, FULL);
    const placed = [];
    for (const id of [2, 10, 13]) placed.push(await place(db, id));
    for (let i = 0; i < 3; i += 1) { await sweep(); await later(); }
    const stages = (await db.rows('SELECT stage FROM orders ORDER BY id')).map((o) => o.stage);
    const charged = [2, 10].map(world.psp.chargedTo);
    const { quantity } = await db.one('SELECT quantity FROM stock');
    await db.rows(`UPDATE orders SET stage = 'confirm' WHERE id = 10`);
    await sweep();
    const lost = (await db.one('SELECT stage FROM orders WHERE id = 10')).stage;
    return { placed, stages, charged, stock: quantity, lost };
  },
  // 키가 잊힌 뒤에는 다시 보내지 않고 조회한다.
  async old() {
    const paid = [];
    for (const stopOld of [true, false]) {
      let moved = 0;
      const design = { ...FULL, stopOld };
      const world = await open(design, { psp: { keyLife: 24 * HOUR, clock: () => Date.now() + moved } });
      const db = world.shop_db;
      const { sweep } = await shop(world, design);
      await place(db, 1);
      await sweep();
      moved = 25 * HOUR;
      await db.rows(`UPDATE orders SET next_at = now(), entered_at = entered_at - interval '25 hours'`);
      await sweep();
      paid.push([world.psp.chargedTo(1), (await db.one('SELECT stage FROM orders')).stage]);
      await world.shop_db.end();
      await world.point_db.end();
    }
    return paid;
  },
  // 작업자 둘이 함께 돌아도 같은 주문을 나눠 갖지 않고, 재고는 한 번만 돌아온다.
  async overlap() {
    const world = await open(FULL);
    const db = world.shop_db;
    await place(db, 1);
    const other = await session('other', { database: 'shop_db' });
    const taken = await Promise.all([db.rows(sql.takeNext), other.rows(sql.takeNext)]);
    await db.rows(`UPDATE orders SET stage = 'undo'`);
    const moved = await Promise.all([db, other].map((at) => inTransaction(at, async () => {
      const { count } = await at.run(sql.moveStage, [1, 'undo', 'refused']);
      if (count) await at.rows('UPDATE stock SET quantity = quantity + 1');
      return count;
    })));
    return { taken: taken.flat().length, moved: moved.sort(), stock: (await db.one('SELECT quantity FROM stock')).quantity };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
