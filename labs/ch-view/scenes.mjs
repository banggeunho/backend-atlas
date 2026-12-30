// 구체화 뷰는 들어오는 묶음만 본다. 원본에 한 일마다 통계가 따라오는지, 통계를 채우는 방법마다 맞는지 본다.
import { eventsSql, n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/06-view');
const EVENTS = 'CREATE TABLE events (at DateTime, seller_id UInt32, visitor_id UInt32, event LowCardinality(String), page String) ENGINE = MergeTree PARTITION BY toYYYYMM(at) ORDER BY (seller_id, at)';
const DAILY = book.codeOf('하루의 합을 담는 표');
const VIEW = book.codeOf('들어올 때마다 더해 넣기');
const REBUILD = book.codeOf('한 달을 옆에 만들어 바꾸기').split(';').map((one) => one.trim()).filter(Boolean);
const SELECT = VIEW.slice(VIEW.indexOf('SELECT'));
const NOV = eventsSql({ rows: 30_000, days: 30, from: '2026-11-01' });
const DEC = eventsSql({ rows: 10_000, days: 10, from: '2026-12-01' });
const fresh = async (ch, { before = [] } = {}) => {
  for (const name of ['daily_mv', 'daily_new', 'daily', 'events']) await ch.run(`DROP TABLE IF EXISTS ${name} SYNC`);
  await ch.run(EVENTS);
  await ch.run(DAILY);
  for (const one of before) await ch.run(`INSERT INTO events ${one}`);
  await ch.run(VIEW);
};
const sums = async (ch) => {
  const { c } = await ch.one("SELECT countIf(event = 'view') AS c FROM events");
  const { s } = await ch.one('SELECT sum(views) AS s FROM daily');
  return [n(c), n(s), c === s ? '맞음' : '다름'];
};

export const T1 = async (ch) => {
  const cases = [
    ['새 기록을 넣음', { before: [] }, [`INSERT INTO events ${DEC}`]],
    ['뷰를 만들기 전에 넣은 기록', { before: [NOV] }, [`INSERT INTO events ${DEC}`]],
    ['원본에서 줄을 지움', { before: [] }, [`INSERT INTO events ${DEC}`, 'DELETE FROM events WHERE seller_id < 150']],
    ['원본의 값을 고침', { before: [] }, [`INSERT INTO events ${DEC}`, "ALTER TABLE events UPDATE event = 'bot' WHERE visitor_id % 10 = 0 SETTINGS mutations_sync = 1"]],
    ['원본의 11월을 떼어 냄', { before: [] }, [`INSERT INTO events ${NOV}`, `INSERT INTO events ${DEC}`, 'ALTER TABLE events DROP PARTITION 202611']],
  ];
  const rows = [];
  for (const [label, options, steps] of cases) {
    await fresh(ch, options);
    for (const sql of steps) await ch.run(sql);
    rows.push([label, ...await sums(ch)]);
  }
  return rows;
};
export const T2 = async (ch) => {
  // 11월은 뷰보다 먼저 있었고, 12월은 뷰가 생긴 뒤에 들어왔다
  const prepare = async () => {
    await fresh(ch, { before: [NOV] });
    await ch.run(`INSERT INTO events ${DEC}`);
  };
  const ways = [
    ['원본 전체를 통계에 더함', [`INSERT INTO daily ${SELECT}`]],
    ['뷰가 생긴 날보다 앞만 더함', [`INSERT INTO daily ${SELECT.replace('GROUP BY', "WHERE at < '2026-12-01 00:00:00'\nGROUP BY")}`]],
    ['같은 것을 한 번 더 돌림', Array(2).fill(`INSERT INTO daily ${SELECT.replace('GROUP BY', "WHERE at < '2026-12-01 00:00:00'\nGROUP BY")}`)],
    ['달마다 옆에 만들어 바꿈, 두 번', [11, 12, 11, 12].flatMap((month) => REBUILD.map((sql) => sql.replaceAll('202612', `2026${month}`)))],
  ];
  const rows = [];
  for (const [label, steps] of ways) {
    await prepare();
    for (const sql of steps) await ch.run(sql);
    rows.push([label, ...await sums(ch)]);
  }
  return rows;
};
/** 합치기 전에는 같은 날과 판매자가 여러 줄이다. sum 없이 읽으면 안 된다 */
export const unsummed = async (ch) => {
  await fresh(ch);
  await ch.run('SYSTEM STOP MERGES daily');
  for (let i = 0; i < 3; i += 1) await ch.run(`INSERT INTO events ${DEC.replace(/numbers\(10000\)/, 'numbers(10000)')} WHERE number % 3 = ${i}`);
  return [(await ch.one('SELECT count() AS c FROM daily')).c > (await ch.one('SELECT count() AS c FROM (SELECT day, seller_id FROM daily GROUP BY day, seller_id)')).c, (await sums(ch))[2]];
};
/** 한국의 새벽 기록이 어느 날로 가는지. 시간대를 적지 않은 열과 적은 열을 견준다 */
export const dayOf = async (ch) => {
  const moment = "toDateTime('2026-12-01 18:00:00', 'UTC')";
  return ch.one(`SELECT toString(toDate(CAST(${moment} AS DateTime))) AS plain, toString(toDate(CAST(${moment} AS DateTime('Asia/Seoul')))) AS seoul`);
};
