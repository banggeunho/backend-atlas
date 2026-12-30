// 시간대가 다른 두 서버가 같은 순간을 적은 값과, 하루를 자르는 자리에 따른 주문 수를 본다. 컨테이너 안에서 돈다.
import { session } from '../tx-common/session.mjs';

const AT = '2026-12-30T14:30:00Z';
export const T1 = async (main) => {
  await main.rows('CREATE TABLE note (writer text, plain timestamp, moment timestamptz)');
  for (const [writer, zone] of [['UTC로 맞춘 서버', 'UTC'], ['서울로 맞춘 서버', 'Asia/Seoul']]) {
    const one = await session(writer);
    await one.rows(`SET TIME ZONE '${zone}'`);
    await one.rows('INSERT INTO note VALUES ($1, $2::timestamptz::timestamp, $2::timestamptz)', [writer, AT]);
    await one.end();
  }
  const reader = await session('reader');
  await reader.rows("SET TIME ZONE 'Asia/Seoul'");
  const rows = await reader.rows('SELECT writer, plain::text AS plain, moment::text AS moment FROM note ORDER BY writer DESC');
  await reader.end();
  return rows.map(({ writer, plain, moment }) => [writer, plain.slice(5, 16), moment.slice(5, 16)]);
};

// 드라이버는 timestamp를 프로그램의 시간대로 읽는다. 시간대마다 같은 값이 어느 순간이 되는지 본다.
export const readAs = async (main) => {
  const read = async (zone) => {
    process.env.TZ = zone;
    return (await main.one("SELECT timestamp '2026-12-30 14:30' AS at")).at.toISOString();
  };
  return [await read('UTC'), await read('Asia/Seoul')];
};

// 서울의 한 시간마다 들어오는 주문. 밤 9시부터 11시가 가장 많고, 31일 0시에 두 시간짜리 특가가 있다고 정했다.
const HOURS = [10, 5, 5, 5, 5, 5, 10, 20, 30, 40, 50, 50, 60, 50, 50, 50, 50, 50, 60, 70, 80, 100, 100, 45];
const SALE = [400, 200];
export const prepare = async (main) => {
  await main.rows('CREATE TABLE orders (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, amount bigint NOT NULL, ordered_at timestamptz NOT NULL)');
  const starts = ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];
  for (const day of starts) {
    for (const [hour, count] of HOURS.entries()) {
      const more = day === '2026-12-31' ? SALE[hour] ?? 0 : 0;
      await main.rows(`INSERT INTO orders (amount, ordered_at) SELECT 10000, ($1::timestamp AT TIME ZONE 'Asia/Seoul') + make_interval(secs => n * 3600.0 / $2::int) FROM generate_series(0, $2::int - 1) AS n`, [`${day} ${String(hour).padStart(2, '0')}:00`, count + more]);
    }
  }
  await main.rows('CREATE INDEX orders_at ON orders (ordered_at)');
  await main.rows('VACUUM ANALYZE orders');
};
export const T2 = async (main) => {
  const byDay = async (zone) => new Map((await main.rows('SELECT (ordered_at AT TIME ZONE $1)::date::text AS day, count(*)::int AS n FROM orders GROUP BY 1', [zone])).map(({ day, n }) => [day, n]));
  const [seoul, utc] = [await byDay('Asia/Seoul'), await byDay('UTC')];
  const show = (value) => `${value.toLocaleString('en-US')}건`;
  return ['2026-12-29', '2026-12-30', '2026-12-31'].map((day) => [`12월 ${day.slice(8)}일`, show(seoul.get(day)), show(utc.get(day))]);
};
