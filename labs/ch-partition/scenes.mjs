// 같은 90일 치를 나누는 단위만 바꿔 저장한다. 파트의 수와 읽은 줄, 한 번에 넣기의 결과를 본다.
import { eventsSql, n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/02-partition');
const TABLE = book.codeOf('달마다 나누고 판매자로 정렬하기');
const UNITS = [['나누지 않음', ''], ['달마다', 'PARTITION BY toYYYYMM(at)'], ['날마다', 'PARTITION BY toDate(at)'], ['판매자마다', 'PARTITION BY seller_id']];
const make = async (ch, name, unit) => {
  const sql = TABLE.replace('CREATE TABLE events', `CREATE TABLE ${name}`).replace('PARTITION BY toYYYYMM(at)', unit);
  await ch.run(sql);
};
const partsOf = async (ch, name) => (await ch.one(`SELECT count() AS c FROM system.parts WHERE active AND table = '${name}'`)).c;

export const T1 = async (ch) => {
  const rows = [];
  for (const [index, [label, unit]] of UNITS.slice(0, 3).entries()) {
    const name = `days_${index}`;
    await make(ch, name, unit);
    await ch.run(`INSERT INTO ${name} ${eventsSql({ days: 90, from: '2026-10-01' })}`);
    await ch.run(`OPTIMIZE TABLE ${name} FINAL`);
    const read = async (where) => n((await ch.cost(`SELECT count(), uniq(visitor_id) FROM ${name} WHERE ${where}`)).read_rows);
    rows.push([label, String(await partsOf(ch, name)), await read('seller_id = 42'), await read("at >= '2026-12-05 00:00:00' AND at < '2026-12-06 00:00:00'")]);
  }
  return rows;
};
export const T2 = async (ch) => {
  const rows = [];
  for (const [index, [label, unit]] of UNITS.entries()) {
    const name = `year_${index}`;
    await make(ch, name, unit);
    const got = await ch.raw(`INSERT INTO ${name} ${eventsSql({ rows: 100_000, days: 365, from: '2026-01-01' })}`);
    if (!got.ok && got.code !== 252) throw new Error(got.text);
    rows.push([label, got.ok ? '들어감' : '거절', String(await partsOf(ch, name))]);
  }
  return rows;
};
export const dropMonth = async (ch) => {
  await make(ch, 'events', 'PARTITION BY toYYYYMM(at)');
  await ch.run(`INSERT INTO events ${eventsSql({ rows: 90_000, days: 90, from: '2026-10-01' })}`);
  await ch.run(book.codeOf('지난 달을 통째로 지우기'));
  return ch.one('SELECT count() AS c, toString(min(at)) AS first FROM events');
};
/** 상한은 삽입 전체가 아니라 덩이마다 본다. 날짜 순서로 잘게 나뉘면 1년 치도 들어간다 */
export const smallBlocks = async (ch) => {
  await make(ch, 'small_blocks', 'PARTITION BY toDate(at)');
  const settings = { max_block_size: 10_000, min_insert_block_size_rows: 10_000, min_insert_block_size_bytes: 0, max_threads: 1, max_insert_threads: 1 };
  const got = await ch.raw(`INSERT INTO small_blocks ${eventsSql({ rows: 100_000, days: 365, from: '2026-01-01' })}`, { settings });
  return got.ok;
};
