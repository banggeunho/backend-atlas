// lab.test.mjs가 컨테이너 안에서 실행하는 장면. SQL은 원고에서 읽는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const book = openChapter('traffic/10-reservation');
const [pay, done] = book.codeOf('기한 안에만 결제로 넘어가기').split('\n\n').map((part) => part.replace(/^--.*\n/gm, '').replace(/;$/, ''));
const giveBack = book.codeOf('기한이 지난 것을 한 묶음 돌려놓기').replace(/;$/, '');
const [a, b, watch] = [await session('a'), await session('b'), await session('watch')];
await watch.rows(`
  DROP TABLE IF EXISTS gate_back, hold, stock;
  CREATE TABLE stock (item_id int PRIMARY KEY, left_count int NOT NULL CHECK (left_count >= 0));
  CREATE TABLE hold (order_key text PRIMARY KEY, item_id int NOT NULL REFERENCES stock, state text NOT NULL, hold_until timestamptz NOT NULL, pay_key text UNIQUE);
  CREATE TABLE gate_back (order_key text PRIMARY KEY);`);
const fill = async (late, fresh) => {
  await watch.rows('INSERT INTO stock VALUES (1, 0), (2, 0)');
  await watch.rows(`
  INSERT INTO hold SELECT 'K' || n, 1 + n % 2, 'held', now() + CASE WHEN n <= ${late} THEN -interval '1 second' ELSE interval '1 hour' END
  FROM generate_series(1, ${late + fresh}) n`);
};
const seen = async () => ({
  left: (await watch.one('SELECT sum(left_count)::int AS n FROM stock')).n,
  told: (await watch.one('SELECT count(*)::int AS n FROM gate_back')).n,
  states: Object.fromEntries((await watch.rows('SELECT state, count(*)::int AS n FROM hold GROUP BY state ORDER BY state')).map(({ state, n }) => [state, n])),
});

const SCENES = {
  // 돌려놓는 작업 둘이 함께 돈다. 앞의 것이 500행을 쥔 채 멈춰 있어도 뒤의 것은 다른 500행을 가져간다.
  async together() {
    await fill(1200, 100);
    await a.rows('BEGIN');
    const first = await a.rows(giveBack);
    // 재고 행은 앞 작업이 쥐고 있어 여기서 기다린다.
    const second = b.rows(giveBack);
    await waitBlocked(watch, b.pid);
    await a.rows('COMMIT');
    const count = (rows) => rows.reduce((sum, { n }) => sum + Number(n), 0);
    const counts = [count(first), count(await second), count(await a.rows(giveBack)), count(await a.rows(giveBack))];
    return { counts, ...(await seen()) };
  },
  // 결제가 먼저 잡으면 돌려놓지 않고, 돌려놓은 뒤에는 결제로 넘어가지 못한다.
  async race() {
    await fill(1, 1);
    const late = await a.rows(pay, ['K1', 'P1']);
    const ok = await a.rows(pay, ['K2', 'P2']);
    await watch.rows(`UPDATE hold SET hold_until = now() - interval '1 minute' WHERE order_key = 'K2'`);
    const back = await b.rows(giveBack);
    const paid = [await a.rows(done, ['K1']), await a.rows(done, ['K2']), await a.rows(done, ['K2'])].map((rows) => rows.length);
    return { late: late.length, ok: ok.length, back: back.map(({ item_id: item, n }) => [item, Number(n)]), paid, ...(await seen()) };
  },
  // 결제가 행을 쥔 채 기한이 지난다. 돌려놓는 작업은 기다리지 않고 건너뛰고, 커밋된 뒤에도 건드리지 않는다.
  async overlap() {
    await fill(0, 1);
    await watch.rows(`UPDATE hold SET hold_until = now() + interval '1 second'`);
    await a.rows('BEGIN');
    const ok = await a.rows(pay, ['K1', 'P1']);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const during = await b.rows(giveBack);
    await a.rows('COMMIT');
    const after = await b.rows(giveBack);
    return { ok: ok.length, during: during.length, after: after.length, ...(await seen()) };
  },
};
report(await SCENES[process.argv[2]]());
process.exit(0);
