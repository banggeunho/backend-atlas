// 읽을 구간을 정하는 방법에 따라 주문이 몇 번 정산되는지 센다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitUntil } from '../tx-common/session.mjs';

const book = openChapter('batch/01-data-interval');
const BY_NOW = book.codeOf('실행한 때에 기대는 조회');
const BY_INTERVAL = book.codeOf('구간을 받는 조회');
const DAY = book.codeOf('서울의 하루를 시각 둘로 바꾸기');
const at = (day, time) => `2026-12-${day}T${time}+09:00`;

const db = await session('batch');
// 주문마다 판매자를 달리해, 정산 결과에 나온 판매자가 곧 읽은 주문이 되게 한다.
const reset = async () => {
  await db.rows(`DROP SCHEMA IF EXISTS clock CASCADE; DROP TABLE IF EXISTS orders;
    CREATE TABLE orders (id bigint GENERATED ALWAYS AS IDENTITY, seller_id text, amount int DEFAULT 1000, paid_at timestamptz)`);
  // 원고의 now()를 그대로 두고 실행한 때만 바꾸려고, 먼저 찾는 스키마에 같은 이름을 둔다.
  await db.rows(`CREATE SCHEMA clock; CREATE TABLE clock.current (at timestamptz); INSERT INTO clock.current VALUES (NULL);
    CREATE FUNCTION clock.now() RETURNS timestamptz LANGUAGE sql STABLE AS 'SELECT at FROM clock.current'`);
};
const pay = (seller, time) => db.rows('INSERT INTO orders (seller_id, paid_at) VALUES ($1, $2)', [seller, time]);
const readAt = async (time) => {
  await db.rows('UPDATE clock.current SET at = $1', [time]);
  await db.rows('SET search_path = clock, pg_catalog, public');
  const rows = await db.rows(BY_NOW);
  await db.rows('RESET search_path');
  return rows.map((row) => row.seller_id).sort();
};
const dayOf = (day) => db.one(DAY, [`2026-12-${day}`]);
const readBetween = async ({ from, to }, sql = BY_INTERVAL) => (await db.rows(sql, [from, to])).map((row) => row.seller_id).sort();
const countOf = (runs, seller) => runs.flat().filter((id) => id === seller).length;

const scenes = {
  // 29일 02시의 실행은 실패했고 09시에 다시 돌렸다. 다음 실행은 30일 02시다.
  async rerun() {
    await reset();
    const early = await readAt(at(28, '02:00'));
    await pay('A', at(28, '05:00')); await pay('B', at(28, '15:00')); await pay('C', at(29, '05:00'));
    // 결제 시각이 실행한 때보다 뒤인 주문도 넣어, 끝을 now()로 막는지 본다.
    await pay('D', at(29, '15:00'));
    const late = await readAt(at(29, '09:00'));
    const day28 = await readBetween(await dayOf(28));
    const byNow = [early, late, await readAt(at(30, '02:00'))];
    const byInterval = [day28, await readBetween(await dayOf(29))];
    return ['A', 'B', 'C', 'D'].map((id) => [id, countOf(byNow, id), countOf(byInterval, id)]);
  },
  async ontime() {
    await reset();
    await pay('A', at(28, '05:00')); await pay('B', at(28, '15:00'));
    const first = await readAt(at(29, '02:00'));
    await pay('C', at(29, '05:00')); await pay('D', at(29, '15:00'));
    return [first, await readAt(at(30, '02:00'))];
  },
  async edges() {
    await reset();
    await pay('start', at(28, '00:00')); await pay('last', at(28, '23:59:59.5')); await pay('next', at(29, '00:00'));
    const between = BY_INTERVAL.replace('>= $1\n  AND paid_at <  $2', 'BETWEEN $1 AND $2');
    const days = [28, 29];
    const midnight = await Promise.all(days.map(async (day) => readBetween(await dayOf(day), between)));
    const second = await Promise.all(days.map((day) => readBetween({ from: at(day, '00:00'), to: at(day, '23:59:59') }, between)));
    const open = await Promise.all(days.map(async (day) => readBetween(await dayOf(day))));
    return [midnight, second, open].map((runs) => ['start', 'last', 'next'].map((id) => countOf(runs, id)));
  },
  async timezone() {
    await reset();
    await pay('morning', at(28, '08:00'));
    const literal = async (zone) => {
      await db.rows(`SET timezone = '${zone}'`);
      const rows = await db.rows(`SELECT seller_id FROM orders WHERE paid_at >= '2026-12-28' AND paid_at < '2026-12-29'`);
      return { found: rows.length, day: await dayOf(28) };
    };
    const [seoul, utc] = [await literal('Asia/Seoul'), await literal('UTC')];
    await db.rows('RESET timezone');
    const hours = await db.one(`SELECT extract(epoch FROM ('2026-11-02'::timestamp AT TIME ZONE 'America/New_York')
      - ('2026-11-01'::timestamp AT TIME ZONE 'America/New_York'))::int / 3600 AS n`);
    return { seoul, utc, newYork: hours.n };
  },
  async lateCommit() {
    await reset();
    const buyer = await session('buyer');
    await buyer.rows('BEGIN');
    await buyer.rows('INSERT INTO orders (seller_id, paid_at) VALUES ($1, $2)', ['late', at(28, '23:59:59')]);
    const before = await readBetween(await dayOf(28));
    await buyer.rows('COMMIT');
    const after = await readBetween(await dayOf(28));
    await buyer.end();
    return { before, after };
  },
  async nowInTransaction() {
    const now = async () => (await db.one('SELECT now()::text AS at')).at;
    await db.rows('BEGIN');
    const first = await now();
    await waitUntil(async () => (await db.one('SELECT clock_timestamp() > now() + interval \'20 ms\' AS ok')).ok, '시각이 지남');
    const second = await now();
    await db.rows('COMMIT');
    return { sameInside: first === second, sameAcross: first === await now() };
  },
  // 옛 코드가 28일과 29일 02시에, 새 코드가 30일에 돈다. 28일을 다시 만들면 겹침이 앞으로 옮겨 가고, 이어 붙이면 없어진다.
  async switchover() {
    await reset();
    await pay('28', at(28, '01:00')); await pay('29', at(29, '01:00')); await pay('day', at(29, '03:00'));
    const [first, second] = [await readAt(at(28, '02:00')), []];
    second.push(...await readAt(at(29, '02:00')));
    const fresh = await readBetween(await dayOf(29));
    const joined = await readBetween({ from: at(29, '02:00'), to: at(30, '00:00') });
    const counts = (runs) => ['28', '29', 'day'].map((id) => countOf(runs, id));
    return { plain: counts([first, second, fresh]), redone: counts([first, await readBetween(await dayOf(28)), fresh]), joined: counts([first, second, joined]) };
  },
  // 취소를 덮어쓰면 다시 실행한 값이 줄고, 별도의 행으로 남기면 그대로다.
  async canceled() {
    const total = async () => (await db.rows(BY_INTERVAL, Object.values(await dayOf(28)))).reduce((sum, row) => sum + Number(row.amount), 0);
    const run = async (cancel) => {
      await reset();
      await pay('A', at(28, '05:00')); await pay('A', at(28, '06:00'));
      const before = await total();
      await cancel();
      return [before, await total()];
    };
    return {
      overwritten: await run(() => db.rows(`UPDATE orders SET amount = 0 WHERE id = 1`)),
      appended: await run(() => db.rows(`INSERT INTO orders (seller_id, amount, paid_at) VALUES ('A', -1000, $1)`, [at(30, '10:00')])),
    };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
