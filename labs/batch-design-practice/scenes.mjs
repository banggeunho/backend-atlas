// 정산을 나누는 횟수와 지급의 키를 바꿔 결과가 달라지는지 본다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('batch/18-design-practice');
const PER_ORDER = book.codeOf('주문마다 수수료를 구해 더하기');
const AFTER_SUM = PER_ORDER.replace('sum(trunc(amount * fee_rate))', 'trunc(sum(amount * fee_rate))');
const { keyOf } = await book.evaluate('지급의 멱등키 만들기', {}, ['keyOf']);
const db = await session('design');
const at = (hour) => new Date(Date.parse('2026-12-28T00:00:00+09:00') + hour * 3_600_000);

const feeOf = async (sql, hours) => {
  let total = 0;
  for (let hour = 0; hour < 24; hour += hours) {
    const [{ fee }] = await db.rows(sql, [at(hour), at(hour + hours)]);
    total += Number(fee);
  }
  return total;
};

const first = { day: '2026-12-28', seller: 's1', seq: 0, run: 8, amount: 100 };
const situations = [
  [first, first],
  [first, { ...first, run: 9 }],
  [first, { ...first, run: 10, seq: 1, amount: 5 }],
];
const keys = [
  () => null,
  ({ run, seller }) => `${run}:${seller}`,
  ({ day, seller }) => `${day}:${seller}`,
  keyOf,
];
// 상대 회사. 받은 키가 처음일 때만 지급한다. 키가 없으면 언제나 새 지급이다.
const payAll = async (requests, key) => {
  await db.rows('DROP TABLE IF EXISTS paid; CREATE TABLE paid (key text UNIQUE, amount int)');
  for (const request of requests) await db.rows('INSERT INTO paid VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [key(request), request.amount]);
  return (await db.rows('SELECT 1 FROM paid')).length;
};

const scenes = {
  async fees() {
    await db.rows(`CREATE TABLE orders AS SELECT n AS id, 's1' AS seller_id, 1990 AS amount, 0.033 AS fee_rate,
      '2026-12-28T00:00:00+09:00'::timestamptz + n * interval '6 minutes' AS paid_at FROM generate_series(0, 239) n`);
    return Promise.all([AFTER_SUM, PER_ORDER].map(async (sql) => [await feeOf(sql, 24), await feeOf(sql, 1)]));
  },
  async keys() {
    const rows = [];
    for (const key of keys) {
      const counts = [];
      for (const requests of situations) counts.push(await payAll(requests, key));
      rows.push(counts);
    }
    return rows;
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
