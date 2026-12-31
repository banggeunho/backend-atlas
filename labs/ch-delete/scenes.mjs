// 300만 줄에서 방문자 한 명과 하루 치를 여러 방법으로 지우고, 보이는 줄과 파일에 남은 줄과 다시 쓴 양을 잰다.
import { eventsSql, n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/11-delete');
const SMALL = { max_threads: 1, max_insert_threads: 1, min_insert_block_size_rows: 250_000 };
const WAIT = { settings: { mutations_sync: 1 } };
export const statements = (title) => book.codeOf(title).split(';').map((one) => one.trim()).filter(Boolean);
const [LIGHT, MASK] = statements('가볍게 지우고, 급하면 파일에서도 빼기');
const HEAVY = LIGHT.replace('DELETE FROM events', 'ALTER TABLE events DELETE');
const [DROP] = statements('하루를 통째로 버리기');
const DAY = "WHERE at < '2026-12-02 00:00:00'";
const on = (sql, name) => sql.replace(/\bevents\b/, name);

const make = async (ch, name) => {
  await ch.run(`CREATE TABLE ${name} (at DateTime, seller_id UInt32, visitor_id UInt32, event LowCardinality(String), page String) ENGINE = MergeTree PARTITION BY toDate(at) ORDER BY (seller_id, at) SETTINGS min_bytes_for_wide_part = 0`);
  await ch.run(`INSERT INTO ${name} ${eventsSql()}`, { settings: SMALL });
  await ch.run(`OPTIMIZE TABLE ${name} FINAL`);
};
export const prepare = async (ch) => { for (const name of ['one_light', 'one_heavy', 'day_light', 'day_heavy', 'day_drop']) await make(ch, name); };
const count = async (ch, name, where, settings) => (await ch.one(`SELECT count() AS c FROM ${name} ${where}`, { settings })).c;
const left = async (ch, name, where) => [n(await count(ch, name, where)), n(await count(ch, name, where, { apply_deleted_mask: 0 }))];
const written = async (ch, name) => {
  await ch.run('SYSTEM FLUSH LOGS');
  return Number((await ch.one(`SELECT sum(ProfileEvents['WriteBufferFromFileDescriptorWriteBytes']) AS b FROM system.part_log WHERE table = '${name}' AND event_type = 'MutatePart'`)).b);
};
const mb = (value) => `${(value / 1e6).toFixed(1)}MB`;
const disk = async (ch, name) => mb((await ch.one(`SELECT sum(bytes_on_disk) AS b FROM system.parts WHERE active AND table = '${name}'`)).b);

export const T1 = async (ch) => {
  const where = 'WHERE visitor_id = 1234';
  const rows = [['지우기 전', ...await left(ch, 'one_light', where), '·']];
  await ch.run(on(LIGHT, 'one_light'), WAIT);
  const first = await written(ch, 'one_light');
  rows.push(['DELETE FROM', ...await left(ch, 'one_light', where), mb(first)]);
  await ch.run(on(MASK, 'one_light'), WAIT);
  rows.push(['이어서 APPLY DELETED MASK', ...await left(ch, 'one_light', where), mb(await written(ch, 'one_light') - first)]);
  await ch.run(on(HEAVY, 'one_heavy'), WAIT);
  rows.push(['ALTER TABLE … DELETE', ...await left(ch, 'one_heavy', where), mb(await written(ch, 'one_heavy'))]);
  return rows;
};
export const T2 = async (ch) => {
  const rows = [['지우기 전', ...await left(ch, 'day_light', DAY), await disk(ch, 'day_light')]];
  for (const [label, name, sql] of [['DELETE FROM', 'day_light', `DELETE FROM day_light ${DAY}`], ['DROP PARTITION', 'day_drop', on(DROP, 'day_drop')]]) {
    await ch.run(sql, WAIT);
    rows.push([label, ...await left(ch, name, DAY), await disk(ch, name)]);
  }
  return rows;
};
/** 고쳐 쓴 뒤에도 쓰지 않는 옛 파트가 잠시 남아 있다 */
export const oldParts = async (ch) => (await ch.one("SELECT countIf(NOT active) AS c FROM system.parts WHERE table = 'one_heavy'")).c;
/** 버린 파티션의 파일도 쓰지 않는 파트로 잠시 남는다 */
export const dropped = async (ch) => (await ch.one("SELECT countIf(NOT active AND rows > 0) AS c FROM system.parts WHERE table = 'day_drop' AND partition = '2026-12-01'")).c;
