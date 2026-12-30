// 같은 기록 300만 줄을 순서만 바꿔 저장하고, 같은 물음이 읽는 줄을 견준다.
import { eventsSql, n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/01-order-by');
const TABLE = book.codeOf('판매자와 시간의 순서로 저장하기');
const ONE = book.codeOf('판매자 하나의 하루를 세기');
const make = async (ch, name, order) => {
  const sql = TABLE.replace('CREATE TABLE events', `CREATE TABLE ${name}`).replace('ORDER BY (seller_id, at)', `ORDER BY (${order})`);
  if (!sql.includes(name) || !sql.includes(`(${order})`)) throw new Error('원고의 표가 바뀜');
  await ch.run(sql);
  await ch.run(`INSERT INTO ${name} ${eventsSql()}`);
  await ch.run(`OPTIMIZE TABLE ${name} FINAL`);
};
const readOf = async (ch, table, sql) => n((await ch.cost(sql.replace('FROM events', `FROM ${table}`))).read_rows);

export const T1 = async (ch) => {
  await make(ch, 'by_time', 'at');
  await make(ch, 'by_seller', 'seller_id, at');
  await make(ch, 'by_visitor', 'visitor_id, at');
  const asks = [
    ['판매자 하나의 하루', ONE],
    ['모든 판매자의 한 시간', "SELECT count() FROM events WHERE at >= '2026-12-05 10:00:00' AND at < '2026-12-05 11:00:00'"],
    ['방문자 하나의 열흘', 'SELECT page FROM events WHERE visitor_id = 1234'],
  ];
  const rows = [];
  for (const [label, sql] of asks) rows.push([label, await readOf(ch, 'by_time', sql), await readOf(ch, 'by_seller', sql), await readOf(ch, 'by_visitor', sql)]);
  return rows;
};
export const T2 = async (ch) => {
  const rows = [];
  for (const [name, order, kinds] of [['first', 'seller_id, at', '맨 앞'], ['after_event', 'event, seller_id, at', '3가지 뒤'], ['after_visitor', 'visitor_id, seller_id, at', '20만 가지 뒤']]) {
    await make(ch, name, order);
    rows.push([order, kinds, await readOf(ch, name, 'SELECT count(), uniq(visitor_id) FROM events WHERE seller_id = 42')]);
  }
  return rows;
};
/** 굵게 자른 시간을 앞에 두어도 한 시간이 묶음 몇 개뿐이면 뒤의 열로 별로 건너뛰지 못한다 */
export const hourFirst = async (ch) => {
  for (const name of ['first', 'after_event', 'after_visitor']) await ch.run(`DROP TABLE IF EXISTS ${name} SYNC`);
  await ch.run(TABLE.replace('CREATE TABLE events', 'CREATE TABLE by_hour').replace('ORDER BY (seller_id, at)', 'ORDER BY (toStartOfHour(at), seller_id, at)'));
  await ch.run(`INSERT INTO by_hour ${eventsSql()}`, { settings: { max_threads: 1, max_insert_threads: 1, min_insert_block_size_rows: 200_000 } });
  await ch.run('OPTIMIZE TABLE by_hour FINAL');
  const read = async (name) => (await ch.cost(ONE.replace('FROM events', `FROM ${name}`))).read_rows;
  return [await read('by_hour'), await read('by_seller')];
};
