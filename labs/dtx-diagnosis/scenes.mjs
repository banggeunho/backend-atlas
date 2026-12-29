// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다. 확인 작업이 멈춘 아침의 주문 200건.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { named, openDatabases } from '../dtx-common/databases.mjs';
import { askCharge, lookUp, startPsp } from '../dtx-common/psp.mjs';
import { report } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/14-diagnosis');
const sql = { ...named(book.codeOf('한 주문의 기록 모으기')), ...named(book.codeOf('모양마다 주문 세기')) };
const pass = (db, minutes) => db.rows(`UPDATE payment SET created_at = created_at - make_interval(mins => $1), check_at = check_at - make_interval(mins => $1)`, [minutes]);

// 1~160 끝남, 161~197 확인이 밀림, 198~200은 방금 들어옴
const open = async () => {
  const { order_db: db } = await openDatabases({
    order_db: `CREATE TABLE payment (order_id int PRIMARY KEY, amount int NOT NULL DEFAULT 45000, state text NOT NULL DEFAULT 'requesting', created_at timestamptz NOT NULL, check_at timestamptz NOT NULL, asked boolean NOT NULL DEFAULT false);
      CREATE TABLE attempt (no int GENERATED ALWAYS AS IDENTITY, order_id int NOT NULL, idem_key text NOT NULL UNIQUE, at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE webhook (no int GENERATED ALWAYS AS IDENTITY, order_id int NOT NULL, handled boolean NOT NULL, at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE theirs (order_id int PRIMARY KEY, net int NOT NULL);`,
  });
  const psp = await startPsp();
  await db.rows(`INSERT INTO payment (order_id, created_at, check_at) SELECT n, now() - at, now() - at + interval '3 min' FROM (SELECT n, CASE WHEN n > 197 THEN interval '1 min' ELSE make_interval(mins => 260 - n) END AS at FROM generate_series(1, 200) n) o`);
  for (let id = 1; id <= 200; id += 1) await charge(db, psp, id, `order-${id}`);
  await db.rows('INSERT INTO webhook (order_id, handled) SELECT n, n <= 160 FROM generate_series(1, 197) n');
  await db.rows(`UPDATE payment SET state = 'paid' WHERE order_id <= 160`);
  for (let i = 0; i < 6; i += 1) await retry(db, psp);
  await db.rows('UPDATE payment SET asked = true WHERE order_id = ANY($1)', [[161, 162, 163, 170, 171, 172, 173, 174, 175, 176, 198, 199]]);
  return { db, psp };
};
const charge = async (db, psp, id, key) => {
  await db.rows('INSERT INTO attempt (order_id, idem_key) VALUES ($1, $2)', [id, key]);
  return askCharge(psp.url, key, { orderId: id, amount: 45000 }, 5000);
};
// 부를 때마다 새 키를 만드는 잘못된 재시도. 한 번에 한 건씩 한다.
const retry = async (db, psp) => {
  const [late] = await db.rows(`SELECT order_id FROM payment WHERE state = 'requesting' AND created_at < now() - interval '10 min' ORDER BY created_at LIMIT 1`);
  if (!late) return;
  const { count } = await db.one('SELECT count(*)::int AS count FROM attempt');
  const answer = await charge(db, psp, late.order_id, `retry-${count}`);
  if (answer?.status === 200) await db.rows(`UPDATE payment SET state = 'paid' WHERE order_id = $1`, [late.order_id]);
};
// 유효한 결제가 하나이고 금액이 주문과 같을 때만 결제된 것으로 본다.
const settled = async (psp, id) => {
  const { status, body } = await lookUp(psp.url, id);
  const valid = status === 200 ? body.filter((payment) => payment.status === 'paid') : [];
  return valid.length === 1 && valid[0].amount === 45000;
};
const copyTheirs = async (db, psp, last = 200) => {
  await db.rows('TRUNCATE theirs');
  for (let id = 1; id <= last; id += 1) await db.rows('INSERT INTO theirs VALUES ($1, $2)', [id, psp.chargedTo(id)]);
};
const check = async (db, psp) => {
  for (const { order_id: id } of await db.rows(`SELECT order_id FROM payment WHERE state = 'requesting' AND check_at < now()`)) {
    if (await settled(psp, id)) await db.rows(`UPDATE payment SET state = 'paid' WHERE order_id = $1 AND state = 'requesting'`, [id]);
  }
};
const count = async (db, psp) => [
  Array.from({ length: 200 }, (_, i) => psp.paidFor(i + 1)).filter((paid) => paid > 1).length,
  (await db.one(`SELECT count(*)::int AS n FROM payment WHERE state = 'requesting'`)).n,
];

const scenes = {
  async first() {
    const rows = [];
    const left = await open();
    rows.push(await count(left.db, left.psp));
    for (let minute = 0; minute < 20; minute += 1) { await pass(left.db, 1); await retry(left.db, left.psp); }
    rows.push(await count(left.db, left.psp));
    await left.db.end();
    const { db, psp } = await open();
    await pass(db, 20);
    rows.push(await count(db, psp));
    await check(db, psp);
    rows.push(await count(db, psp));
    // 확인이 다 끝난 뒤에는 재시도를 켜도 보낼 것이 없다.
    for (let i = 0; i < 5; i += 1) await retry(db, psp);
    return { rows, after: await count(db, psp) };
  },
  async shapes() {
    const { db, psp } = await open();
    await copyTheirs(db, psp);
    const collected = await db.rows(sql.collect, [161]);
    return { shapes: await db.rows(sql.shapes), collected: collected.map((row) => [row.source, row.ref]) };
  },
  // 환불하면 묶음에서 빠지고, 한쪽에만 있는 기록은 따로 나온다.
  async sides() {
    const { db, psp } = await open();
    const twice = Array.from({ length: 200 }, (_, i) => i + 1).filter((id) => psp.paidFor(id) > 1);
    for (const id of twice) psp.payments.findLast((payment) => payment.orderId === id).status = 'cancelled';
    // 160번은 취소됐고, 201번은 결제사에만, 199번은 우리에게만 있다.
    psp.payments.find((payment) => payment.orderId === 160).status = 'cancelled';
    psp.payments.push({ id: 'pay_x', orderId: 201, amount: 45000, status: 'paid' });
    psp.payments.find((payment) => payment.orderId === 190).status = 'cancelled';
    await check(db, psp);
    await copyTheirs(db, psp, 201);
    await db.rows('DELETE FROM theirs WHERE order_id = 199');
    const shapes = Object.fromEntries((await db.rows(sql.shapes)).map((row) => [row.shape, row.total]));
    return { shapes, cancelled: (await db.one('SELECT state FROM payment WHERE order_id = 190')).state };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
