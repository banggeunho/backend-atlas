// PostgreSQL 옆의 컨테이너 안에서 두 표를 만들고, 원고의 SQL이 낸 답도 함께 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';
import { T1, T2 } from './scenes.mjs';

const main = await session('main');
const result = { T1: await T1(main), T2: await T2(main) };
const ZONE = 'America/New_York';
try {
  const book = openChapter('api-contract/04-future-time');
  const ask = async (text, zone = ZONE) => (await main.one(book.codeOf('그 시각이 몇 번 오는지 묻기'), [text, zone])).answer;
  result.answers = [await ask('2027-03-14 02:30'), await ask('2027-11-07 01:30'), await ask('2027-06-01 09:00'), await ask('2027-03-14 02:30', 'Asia/Seoul')];
  const night = (day) => main.rows(`SELECT to_char(at AT TIME ZONE $2, 'FMHH24:MI') AS wall FROM unnest(ARRAY['05:30', '06:30', '07:30']) AS t, LATERAL (SELECT ($1 || ' ' || t || 'Z')::timestamptz AS at) AS u`, [day, ZONE]).then((rows) => rows.map(({ wall }) => wall));
  result.nights = [await night('2027-03-14'), await night('2027-11-07')];
  const [create, update] = book.codeOf('예약의 두 가지 시각').split('-- 시간대 규칙이');
  await main.rows(create);
  // 옛 규칙으로 계산한 듯 한 시간 어긋난 순간을 넣는다. 지난 예약은 그대로 남아야 한다.
  await main.rows(`INSERT INTO booking SELECT id, wall, $1, (wall AT TIME ZONE $1) + interval '1 hour' FROM (VALUES (1, timestamp '2020-06-01 09:00'), (2, timestamp '2090-06-01 09:00')) AS v(id, wall)`, [ZONE]);
  await main.rows(`--${update}`);
  result.fixed = (await main.rows('SELECT starts_at = starts_local AT TIME ZONE zone AS ok FROM booking ORDER BY id')).map(({ ok }) => ok);
  result.months = Object.values(await main.one(`SELECT to_char(date '2027-01-31' + interval '1 month', 'FMMM-DD') AS a, to_char(date '2027-01-31' + interval '1 month' + interval '1 month', 'FMMM-DD') AS b, to_char(date '2027-01-31' + interval '2 months', 'FMMM-DD') AS c, to_char(date '2027-01-31' + interval '3 months', 'FMMM-DD') AS d`));
} catch (error) { result.missing = error.message; }
report(result);
process.exit(0);
