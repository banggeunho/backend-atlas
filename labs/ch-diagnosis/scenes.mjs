// 같은 물음을 다섯 가지로 망가뜨려 query_log에 남는 신호를 견주고, 조회의 모양마다 모두 읽은 줄을 더한다.
import { eventsSql, n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/13-diagnosis');
const SMALL = { max_threads: 1, max_insert_threads: 1, min_insert_block_size_rows: 250_000 };
const DAY = "at >= '2026-12-05 00:00:00' AND at < '2026-12-06 00:00:00'";
const NORMAL = `SELECT event, count() FROM events WHERE seller_id = 7 AND ${DAY} GROUP BY event`;

export const prepare = async (ch) => {
  await ch.run('CREATE TABLE events (at DateTime, seller_id UInt32, visitor_id UInt32, event LowCardinality(String), page String) ENGINE = MergeTree PARTITION BY toDate(at) ORDER BY (seller_id, at)');
  await ch.run(`INSERT INTO events ${eventsSql()}`, { settings: SMALL });
  await ch.run('OPTIMIZE TABLE events FINAL');
  await ch.run('CREATE TABLE members (visitor_id UInt32, name String) ENGINE = MergeTree ORDER BY visitor_id');
  await ch.run("INSERT INTO members SELECT number, concat('손님 ', toString(number)) FROM numbers(200000)", { settings: SMALL });
};
const signal = async (ch, sql) => {
  const mark = `sign-${Math.random().toString(36).slice(2)}`;
  await ch.run(`${sql} FORMAT Null`, { settings: { max_threads: 2, use_query_condition_cache: 0, log_comment: mark } });
  await ch.run('SYSTEM FLUSH LOGS');
  const row = await ch.one(`SELECT read_rows, ProfileEvents['SelectedParts'] AS parts, ProfileEvents['SelectedMarks'] AS marks, ProfileEvents['SelectedMarksTotal'] AS total FROM system.query_log WHERE type = 'QueryFinish' AND log_comment = '${mark}'`);
  return [n(row.read_rows), n(row.parts), `${n(row.marks)} / ${n(row.total)}`];
};
export const T1 = async (ch) => {
  const rows = [];
  for (const [label, sql] of [
    ['어제의 조회', NORMAL],
    ['판매자 대신 방문자로 물음', NORMAL.replace('seller_id = 7', 'visitor_id = 7')],
    ['날짜를 글자로 바꿔 견줌', NORMAL.replace(DAY, "formatDateTime(at, '%Y-%m-%d') = '2026-12-05'")],
    ['회원 표를 조인함', NORMAL.replace('FROM events', 'FROM events JOIN members USING (visitor_id)')],
  ]) rows.push([label, ...await signal(ch, sql)]);
  await ch.run('SYSTEM STOP MERGES events');
  for (let i = 0; i < 200; i += 1) await ch.run(`INSERT INTO events SELECT toDateTime('2026-12-05 00:00:00') + number * 400 + ${i}, number % 1000, number, 'view', '/a' FROM numbers(200)`);
  rows.push(['작은 파트 200개가 쌓임', ...await signal(ch, NORMAL)]);
  return rows;
};
export const T2 = async (ch) => {
  const names = [['판매자 화면', (i) => `SELECT count() FROM events WHERE seller_id = ${100 + i} AND at < '2026-12-02 00:00:00' SETTINGS log_comment = 'shape'`, 200],
    ['방문자 찾기', (i) => `SELECT count() FROM events WHERE visitor_id = ${1000 + i} SETTINGS log_comment = 'shape'`, 40],
    ['주간 보고서', () => "SELECT event, uniq(visitor_id) FROM events GROUP BY event SETTINGS log_comment = 'shape'", 1]];
  await ch.run('DROP TABLE events');
  await ch.run('DROP TABLE members');
  await prepare(ch);
  await ch.run('TRUNCATE TABLE system.query_log');
  for (const [, sql, times] of names) for (let i = 0; i < times; i += 1) await ch.run(sql(i), { settings: { use_query_condition_cache: 0 } });
  await ch.run('SYSTEM FLUSH LOGS');
  const shapes = await ch.rows(book.codeOf('조회의 모양마다 모두 읽은 줄'));
  const nameOf = (sample) => (sample.includes('visitor_id =') ? '방문자 찾기' : sample.includes('uniq(') ? '주간 보고서' : '판매자 화면');
  return shapes.filter((row) => / FROM events/.test(row.sample)).map((row) => [nameOf(row.sample), n(row.times), n(Math.round(row.total_rows / row.times)), n(row.total_rows)]);
};
/** 판매자 번호를 여섯 자리 글자로 맞추면 파트는 그대로이고 하루를 모두 읽는다 */
export const sellerAsText = async (ch) => [await signal(ch, NORMAL), await signal(ch, NORMAL.replace('seller_id = 7', "leftPad(toString(seller_id), 6, '0') = '000007'"))].map(([rows, parts]) => [rows, parts]);
