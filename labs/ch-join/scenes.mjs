// 화면 기록 300만 줄과 회원 20만 줄을 조인하며 어느 쪽이 메모리에 올라가는지에 따라 쓴 메모리와 임시 파일을 잰다.
import { eventsSql } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/10-join');
const SMALL = { max_threads: 1, max_insert_threads: 1, min_insert_block_size_rows: 250_000 };
const [BIG_RIGHT, SMALL_RIGHT] = book.codeOf('같은 답을 내는 두 조인').split(';').map((one) => one.trim()).filter(Boolean);
const [DICTIONARY, LOOKUP] = book.codeOf('회원 등급을 사전에서 찾기').split(';').map((one) => one.trim()).filter(Boolean);
const KEEP = { query_plan_join_swap_table: 'false' };
const LIMIT = { max_memory_usage: 120_000_000 };
const NO_FILE = { max_bytes_ratio_before_external_join: 0 };

export const prepare = async (ch) => {
  await ch.run('CREATE TABLE events (at DateTime, seller_id UInt32, visitor_id UInt32, event LowCardinality(String), page String) ENGINE = MergeTree ORDER BY (seller_id, at)');
  await ch.run(`INSERT INTO events ${eventsSql()}`, { settings: SMALL });
  await ch.run('CREATE TABLE members (visitor_id UInt32, grade LowCardinality(String), name String) ENGINE = MergeTree ORDER BY visitor_id');
  await ch.run("INSERT INTO members SELECT number, ['일반', '단골', '귀한 손님'][1 + cityHash64(number) % 3], concat('손님 ', toString(number)) FROM numbers(200000)", { settings: SMALL });
  await ch.run(DICTIONARY.replace("TABLE 'members'", "TABLE 'members' USER 'default' PASSWORD 'lab'"));
  await ch.run('SYSTEM RELOAD DICTIONARY member_grade');
};
/** 조인 하나를 돌려 메모리(MB), 임시 파일에 쓴 양(MB), 걸린 시간을 돌려준다. 멈추면 오류 번호만 */
export const measure = async (ch, sql, settings = {}) => {
  const mark = `join-${Math.random().toString(36).slice(2)}`;
  const got = await ch.raw(`${sql} FORMAT Null`, { settings: { max_threads: 2, ...settings, log_comment: mark } });
  if (!got.ok) return { stopped: got.code || Number(got.text.match(/Code: (\d+)/)[1]) };
  await ch.run('SYSTEM FLUSH LOGS');
  return ch.one(`SELECT memory_usage / 1e6 AS memory, ProfileEvents['ExternalJoinUncompressedBytes'] / 1e6 AS file, query_duration_ms AS ms FROM system.query_log WHERE type = 'QueryFinish' AND log_comment = '${mark}'`);
};
const best = async (ch, sql, settings) => {
  const runs = [];
  for (let turn = 0; turn < 3; turn += 1) runs.push(await measure(ch, sql, settings));
  return runs.sort((a, b) => a.memory - b.memory)[1];
};
const about = (value) => (value < 5 ? '5MB보다 적음' : `약 ${Math.round(value / 10) * 10}MB`);
// 표 1은 서버의 메모리 안에서 끝나도록 줄만 센다
const counting = (sql) => sql.replace('uniq(e.page), max(e.at)', 'count()');
export const T1 = async (ch) => {
  const rows = [];
  for (const [label, sql, settings] of [
    ['회원 20만 줄', SMALL_RIGHT, { ...KEEP, ...NO_FILE }],
    ['기록 300만 줄', BIG_RIGHT, { ...KEEP, ...NO_FILE }],
    ['기록 300만 줄, 자리를 바꾸게 둠', BIG_RIGHT, NO_FILE],
  ]) rows.push([label, about((await best(ch, counting(sql), settings)).memory)]);
  return rows;
};
export const T2 = async (ch) => {
  const rows = [];
  for (const [label, sql, settings] of [
    ['그대로', BIG_RIGHT, { ...KEEP, ...NO_FILE }],
    ['파일에 나눠 쓰게 함', BIG_RIGHT, KEEP],
    ['회원을 오른쪽에 둠', SMALL_RIGHT, { ...KEEP, ...NO_FILE }],
    ['사전에서 찾음', LOOKUP, NO_FILE],
  ]) {
    const got = await best(ch, sql, { ...LIMIT, ...settings });
    rows.push(got.stopped ? [label, '멈춤', '·'] : [label, '끝남', got.file ? about(got.file) : '0']);
  }
  return rows;
};
export const texts = { BIG_RIGHT, SMALL_RIGHT, LOOKUP };
export const oldDefaults = async (ch) => {
  const read = (settings) => ch.rows("SELECT name, value FROM system.settings WHERE name IN ('query_plan_join_swap_table', 'max_bytes_ratio_before_external_join') ORDER BY name", { settings });
  const flat = (rows) => rows.map((row) => String(row.value));
  return [flat(await read({})), flat(await read({ compatibility: '24.3' }))];
};
/** 번호의 값이 50만을 넘는 회원이 생기면 FLAT은 읽지 못하고 HASHED는 읽는다 */
export const bigNumber = async (ch) => {
  await ch.run('CREATE TABLE grown (visitor_id UInt32, grade String) ENGINE = MergeTree ORDER BY visitor_id');
  await ch.run("INSERT INTO grown VALUES (1, '일반'), (600000, '단골')");
  const grown = DICTIONARY.replace("TABLE 'members'", "TABLE 'grown' USER 'default' PASSWORD 'lab'");
  const works = async (name, sql) => {
    await ch.run(sql.replace('member_grade', name));
    return (await ch.raw(`SELECT dictGet('${name}', 'grade', 600000)`)).ok;
  };
  return [await works('grown_hashed', grown), await works('grown_flat', grown.replace('HASHED()', 'FLAT()'))];
};
