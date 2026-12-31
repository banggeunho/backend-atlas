// 처음 만든 표와 고친 표에 같은 기록을 넣고 다섯 가지를 견준다.
import { eventsSql, n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/14-design-practice');
const SMALL = { max_threads: 1, max_insert_threads: 1, min_insert_block_size_rows: 250_000 };
const FIRST = book.codeOf('처음 만든 표');
const FIXED = book.codeOf('고친 표');
const [DAILY, VIEW] = book.codeOf('하루마다의 상태를 모으기').split(';').map((one) => one.trim()).filter(Boolean);
const ROWS = 1_000_000;
const FROM = `(${eventsSql({ rows: ROWS })})`;

export const prepare = async (ch) => {
  await ch.run(FIRST);
  await ch.run(FIXED);
  await ch.run(DAILY);
  await ch.run(VIEW);
  await ch.run(`INSERT INTO events_first SELECT toString(generateUUIDv4()), toString(at), toString(seller_id), toString(visitor_id), event, page FROM ${FROM}`, { settings: SMALL });
  await ch.run(`INSERT INTO events (at, seller_id, visitor_id, event, page) SELECT * FROM ${FROM}`, { settings: SMALL });
  for (const name of ['events_first', 'events', 'seller_daily']) await ch.run(`OPTIMIZE TABLE ${name} FINAL`);
};
const disk = async (ch, ...names) => `${((await ch.one(`SELECT sum(bytes_on_disk) AS b FROM system.parts WHERE active AND table IN (${names.map((name) => `'${name}'`)})`)).b / 1e6).toFixed(0)}MB`;
const read = async (ch, sql) => n((await ch.cost(sql, { settings: { use_query_condition_cache: 0 } })).read_rows);
const parts = async (ch, name) => (await ch.one(`SELECT count() AS c FROM system.parts WHERE active AND table = '${name}'`)).c;
const row = (id) => ({ event_id: `x-${id}`, at: '2026-12-05 10:00:00', seller_id: 7, visitor_id: 900_000 + id, event: 'view', page: '/a' });
const line = (id, first) => { const { event_id: eventId, ...rest } = row(id); return JSON.stringify(first ? { event_id: eventId, ...rest, seller_id: '7', visitor_id: String(rest.visitor_id) } : rest); };
const send = (ch, name, lines, settings) => ch.run(`INSERT INTO ${name} FORMAT JSONEachRow`, { body: lines.join('\n'), settings });

export const T1 = async (ch) => {
  const rows = [['100만 줄의 디스크', await disk(ch, 'events_first'), await disk(ch, 'events', 'seller_daily')]];
  rows.push(['판매자의 하루를 셀 때 읽은 줄',
    await read(ch, "SELECT count() FROM events_first WHERE seller_id = '7' AND at LIKE '2026-12-05%'"),
    await read(ch, "SELECT count() FROM events WHERE seller_id = 7 AND at >= '2026-12-05 00:00:00' AND at < '2026-12-06 00:00:00'")]);
  rows.push(['판매자의 열흘 방문자를 셀 때', await read(ch, "SELECT uniq(visitor_id) FROM events_first WHERE seller_id = '7'"), await read(ch, book.codeOf('방문자를 묻는 조회'))]);
  for (const name of ['events_first', 'events']) await ch.run(`SYSTEM STOP MERGES ${name}`);
  const before = [await parts(ch, 'events_first'), await parts(ch, 'events')];
  for (let id = 0; id < 200; id += 1) await send(ch, 'events_first', [line(id, true)], { async_insert: 0 });
  const batch = Array.from({ length: 200 }, (_, id) => line(id, false));
  await send(ch, 'events', batch, { async_insert: 0 });
  rows.push(['200줄이 들어오며 는 파트', n(await parts(ch, 'events_first') - before[0]), n(await parts(ch, 'events') - before[1])]);
  await send(ch, 'events_first', [line(0, true)], { async_insert: 0 });
  await send(ch, 'events', batch, { async_insert: 0 });
  rows.push(['다시 보낸 뒤 겹친 줄',
    n(Number((await ch.one("SELECT count() - uniqExact(event_id) AS c FROM events_first WHERE event_id LIKE 'x-%'")).c)),
    n(Number((await ch.one('SELECT count() - uniqExact(visitor_id) AS c FROM events WHERE visitor_id >= 900000')).c))]);
  return rows;
};
/** 다시 보낸 묶음은 합계 표에서도 한 번만 센다 */
export const daily = async (ch) => (await ch.one("SELECT sum(views) AS v FROM seller_daily WHERE seller_id = 7 AND day = '2026-12-05'")).v;
export const original = async (ch) => (await ch.one("SELECT count() AS v FROM events WHERE seller_id = 7 AND toDate(at) = '2026-12-05'")).v;
export const withoutWindow = async (ch) => {
  await ch.run(FIXED.replace('TABLE events', 'TABLE plain_events'));
  await ch.run(DAILY.replace('TABLE seller_daily', 'TABLE plain_daily').replace(/\s+SETTINGS[\s\S]*$/, ''));
  await ch.run(VIEW.replace('seller_daily_view', 'plain_view').replace('TO seller_daily', 'TO plain_daily').replace('FROM events', 'FROM plain_events'));
  const batch = Array.from({ length: 200 }, (_, id) => line(id, false));
  for (let turn = 0; turn < 2; turn += 1) await send(ch, 'plain_events', batch, { async_insert: 0 });
  return [Number((await ch.one('SELECT count() AS c FROM plain_events')).c), Number((await ch.one('SELECT sum(views) AS c FROM plain_daily')).c)];
};
/** 한 달을 옆 표로 바꿀 때 지금 표의 다른 날을 넣지 않으면 그날들이 사라진다 */
export const repair = async (ch, keepOthers) => {
  const day = "toDate(at) = '2026-12-05'";
  for (const name of ['shown', 'beside']) {
    await ch.run(`DROP TABLE IF EXISTS ${name} SYNC`);
    await ch.run(FIXED.replace('TABLE events', `TABLE ${name}`));
  }
  await ch.run(`INSERT INTO shown SELECT * FROM events WHERE seller_id < 10 AND NOT (${day} AND seller_id = 7)`);
  await ch.run(`INSERT INTO beside SELECT * FROM events WHERE seller_id < 10 AND ${day}`);
  if (keepOthers) await ch.run(`INSERT INTO beside SELECT * FROM shown WHERE NOT ${day}`);
  await ch.run('ALTER TABLE shown REPLACE PARTITION 202612 FROM beside');
  const lines = async (name) => (await ch.one(`SELECT count() AS c FROM ${name} WHERE seller_id < 10`)).c;
  return await lines('shown') === await lines('events');
};
