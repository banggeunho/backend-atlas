// 날마다의 방문자를 답으로 저장한 것과 세는 중간 상태로 저장한 것을 견준다.
import { n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/07-states');
const TABLE = book.codeOf('날마다 세던 상태를 담는 표');
const FILL = book.codeOf('상태로 바꿔 넣기');
const READ = book.codeOf('상태를 합쳐 답을 내기').replace(/;?\s*$/, '');
// 열흘, 300만 줄, 판매자 셋. 열 번 가운데 여덟은 늘 오는 20만 명 가운데 하나이고 둘은 처음 온 사람이다
const VISITS = `INSERT INTO events SELECT toDateTime('2026-12-01 00:00:00') + intDiv(number * 864000, 3000000) AS at, toUInt32(cityHash64(number, 1) % 3) AS seller_id,
  toUInt32(if(number % 10 < 8, cityHash64(number, 2) % 200000, 1000000 + number)) AS visitor_id, 10 + cityHash64(number, 3) % 90 AS stay FROM numbers(3000000)`;
export const prepare = async (ch) => {
  await ch.run('CREATE TABLE events (at DateTime, seller_id UInt32, visitor_id UInt32, stay UInt32) ENGINE = MergeTree ORDER BY (seller_id, at)');
  await ch.run(VISITS);
  await ch.run(TABLE);
  await ch.run(FILL);
  await ch.run(TABLE.replace('daily_states', 'exact_states').replace('AggregateFunction(uniq,', 'AggregateFunction(uniqExact,'));
  await ch.run(FILL.replace('daily_states', 'exact_states').replace('uniqState(', 'uniqExactState('));
  await ch.run('CREATE TABLE daily_answers (day Date, seller_id UInt32, visitors UInt32) ENGINE = MergeTree ORDER BY (seller_id, day)');
  await ch.run('INSERT INTO daily_answers SELECT toDate(at) AS day, seller_id, uniqExact(visitor_id) FROM events GROUP BY day, seller_id');
  for (const name of ['events', 'daily_states', 'exact_states', 'daily_answers']) await ch.run(`OPTIMIZE TABLE ${name} FINAL`);
};
const gap = (value, truth) => (value === truth ? '0%' : `${value > truth ? '+' : '-'}${Math.abs((value / truth - 1) * 100).toFixed(1)}%`);
const EXACT = READ.replace('daily_states', 'exact_states').replace('uniqMerge(', 'uniqExactMerge(');

export const T1 = async (ch) => {
  const only = (sql) => sql.replace('GROUP BY seller_id', 'AND seller_id = 1\nGROUP BY seller_id');
  const truth = (await ch.one('SELECT uniqExact(visitor_id) AS v FROM events WHERE seller_id = 1')).v;
  const answers = [
    ['날마다의 답을 더함', (await ch.one('SELECT sum(visitors) AS v FROM daily_answers WHERE seller_id = 1')).v],
    ['날마다의 상태를 합침(uniq)', (await ch.one(only(READ))).visitors],
    ['날마다의 상태를 합침(uniqExact)', (await ch.one(only(EXACT))).visitors],
    ['원본에서 다시 셈', truth],
  ];
  return answers.map(([label, value]) => [label, n(value), gap(value, truth)]);
};
export const T2 = async (ch) => {
  const rows = [];
  const ask = { events: 'SELECT seller_id, uniqExact(visitor_id) FROM events GROUP BY seller_id', daily_states: READ, exact_states: EXACT };
  for (const [label, name] of [['원본', 'events'], ['uniq의 상태', 'daily_states'], ['uniqExact의 상태', 'exact_states']]) {
    const { read_rows: read } = await ch.cost(ask[name]);
    const { b } = await ch.one(`SELECT sum(bytes_on_disk) AS b FROM system.parts WHERE active AND table = '${name}'`);
    rows.push([label, n(read), `${(b / 1e6).toFixed(1)}MB`]);
  }
  return rows;
};
export const average = async (ch) => {
  const right = (await ch.one('SELECT avg(stay) AS v FROM events')).v;
  await ch.run('CREATE TABLE stay_states (day Date, seller_id UInt32, stay AggregateFunction(avg, UInt32)) ENGINE = AggregatingMergeTree ORDER BY (seller_id, day)');
  await ch.run('INSERT INTO stay_states SELECT toDate(at), seller_id, avgState(stay) FROM events GROUP BY ALL');
  return [right, (await ch.one('SELECT avgMerge(stay) AS v FROM stay_states')).v];
};
/** 한 달만 바꿔도 다른 달의 상태가 남는지 */
export const swapMonth = async (ch) => {
  for (const name of ['kept', 'next']) await ch.run(TABLE.replace('daily_states', name));
  const put = (name, day) => ch.run(`INSERT INTO ${name} SELECT toDate('${day}'), 1, uniqState(toUInt32(number)) FROM numbers(10)`);
  await put('kept', '2026-11-30');
  await put('kept', '2026-12-01');
  await put('next', '2026-12-02');
  await ch.run('ALTER TABLE kept REPLACE PARTITION 202612 FROM next');
  return (await ch.rows('SELECT DISTINCT toString(day) AS day FROM kept ORDER BY day')).map(({ day }) => day);
};
