// 원문 저장소와 PostgreSQL에 차례로 저장하며 정한 자리에서 멈추거나 끼어든다.
import { createHash } from 'node:crypto';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { makeStore } from '../collect-common/store.mjs';
import { inTransaction, named, stopsAt, untilStopped } from '../dtx-common/databases.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const book = openChapter('data-collection/07-raw-storage');
const sql = named(book.codeOf('쓴다고 적고, 지운다고 적기'));
const db = await session('admin');
const other = await session('cleaner');
await db.rows(`DROP TABLE IF EXISTS fetch_log, raw_file; DROP SEQUENCE IF EXISTS sent_no;
  CREATE TABLE raw_file (hash text PRIMARY KEY, name uuid NOT NULL DEFAULT gen_random_uuid(), used_at timestamptz NOT NULL DEFAULT now(), deleting boolean NOT NULL DEFAULT false);
  ${book.codeOf('요청마다 한 줄씩 적는 표')}`);
const reset = () => db.rows('TRUNCATE fetch_log, raw_file');
const hashOf = (body) => createHash('sha256').update(body).digest('hex');
const BODY = '{"price": 21000, "id": 7031, "price": 19000}';

const nextNo = async () => (await db.one(`SELECT nextval('sent_no') AS no`)).no;
const saveLog = (no, hash) => db.rows(
  `INSERT INTO fetch_log (sent_no, vendor, product_key, url, asked_with, sent_at, received_at, status, raw_hash) VALUES ($1, 'da', '7031', '/7031', 'ko', now(), now(), 200, $2)`, [no, hash]);
const record = (no, hash, name) => inTransaction(db, async () => {
  const { count } = await db.run(sql.holdRaw, [hash, name]);
  if (count === 1) await saveLog(no, hash);
  return count === 1;
});
const rawFirst = async (store, stop = () => {}) => {
  const no = await nextNo();
  const hash = hashOf(BODY);
  const { name, deleting } = await db.one(sql.useRaw, [hash]);
  if (deleting) return false;
  await store.put(name, BODY);
  stop('put');
  return record(no, hash, name);
};
const logFirst = async (store, stop) => {
  const no = await nextNo();
  const hash = hashOf(BODY);
  const { name } = await db.one(sql.useRaw, [hash]);
  await saveLog(no, hash);
  stop('log');
  await store.put(name, BODY);
};
const logs = () => db.rows('SELECT l.sent_no, r.name FROM fetch_log l JOIN raw_file r ON r.hash = l.raw_hash ORDER BY l.sent_no');
const broken = async (store) => {
  const found = await Promise.all((await logs()).map(({ name }) => store.get(name)));
  return found.filter((body) => body === undefined).length;
};

const orders = async () => {
  const row = async (work) => {
    await reset();
    const store = makeStore();
    await untilStopped(() => work(store));
    return { store, log: (await logs()).length, files: store.count(), broken: await broken(store) };
  };
  const [first, second, third] = [
    await row((store) => logFirst(store, stopsAt('log'))),
    await row((store) => rawFirst(store, stopsAt('put'))),
    // 멈춘 뒤 같은 내용으로 한 번 더 수집한다.
    await row(async (store) => { await untilStopped(() => rawFirst(store, stopsAt('put'))); await rawFirst(store); }),
  ];
  return [first, second, third].map(({ store, ...seen }) => seen);
};
// 원문을 먼저 한 쪽은 다시 수집하면 이어진다.
const again = async () => {
  await reset();
  const store = makeStore();
  await untilStopped(() => rawFirst(store, stopsAt('put')));
  await rawFirst(store);
  return { files: store.count(), broken: await broken(store) };
};

// 오래된 원문 하나가 있고 기록은 모두 지워졌다.
const old = async () => {
  await reset();
  const store = makeStore();
  const { name } = await db.one(sql.useRaw, [hashOf(BODY)]);
  await store.put(name, BODY);
  await db.rows(`UPDATE raw_file SET used_at = now() - interval '9 days'`);
  return { store, name };
};
const hasRaw = async (store) => (await logs()).length === 1 && (await broken(store)) === 0;
const checkThenDelete = async () => {
  const { store, name } = await old();
  const free = (await other.one('SELECT NOT EXISTS (SELECT FROM fetch_log WHERE raw_hash = $1) AS free', [hashOf(BODY)])).free;
  const no = await nextNo();
  if (await store.get(name)) await saveLog(no, hashOf(BODY)); // 이미 있으니 올리지 않는다
  if (free) await store.remove(name);
  return hasRaw(store);
};
const clean = async (store, between = async () => {}) => {
  const marked = await other.rows(sql.markOld);
  await between();
  for (const { hash, name } of marked) {
    await store.remove(name);
    await other.rows(sql.forget, [hash, name]);
  }
  return marked.length;
};
const beforeMark = async () => {
  const { store } = await old();
  await rawFirst(store);
  const marked = await clean(store);
  return { has: await hasRaw(store), marked };
};
const afterMark = async () => {
  const { store, name } = await old();
  let waited;
  await clean(store, async () => { waited = !(await rawFirst(store)); });
  await rawFirst(store);
  await store.remove(name); // 늦게 도착한 지우기
  return { has: await hasRaw(store), waited };
};
// 수집이 행을 쥔 채 커밋하기 전에 정리가 오면, 기다렸다가 새 used_at을 보고 건너뛴다.
const sameMoment = async () => {
  await old();
  await db.rows('BEGIN');
  await db.rows(sql.useRaw, [hashOf(BODY)]);
  const marking = other.rows(sql.markOld);
  const watch = await session('watch');
  await waitBlocked(watch, other.pid);
  await db.rows('COMMIT');
  const marked = (await marking).length;
  await watch.end();
  return marked;
};
// 올리다가 하루 넘게 멈춘 수집: 정리가 끝난 뒤에는 기록하지 못하고 다시 한다.
const lateRecord = async () => {
  const { store, name } = await old();
  const no = await nextNo();
  await clean(store);
  const kept = await record(no, hashOf(BODY), name);
  await rawFirst(store);
  return { kept, has: await hasRaw(store) };
};
// 지운다고 적은 뒤 꺼진 정리는 다음 실행이 이어 하고, 늦은 forget은 새 행을 지우지 못한다.
const stoppedCleaner = async () => {
  const { store } = await old();
  const [first] = await other.rows(sql.markOld);
  await rawFirst(store); // deleting을 보고 그만둔다. used_at은 새로워진다
  const again = await clean(store);
  await rawFirst(store);
  await other.rows('UPDATE raw_file SET deleting = true');
  const late = (await other.run(sql.forget, [first.hash, first.name])).count;
  return { again, late };
};
// 기록이 행을 쥔 채 커밋하기 전에 정리가 와도, 하루 지난 행을 지운다고 적지 않는다.
const recordFirst = async () => {
  const { name } = await old();
  const no = await nextNo();
  await db.rows('BEGIN');
  await db.rows(sql.holdRaw, [hashOf(BODY), name]);
  await saveLog(no, hashOf(BODY));
  const marking = other.rows(sql.markOld);
  const watch = await session('watch');
  await waitBlocked(watch, other.pid);
  await db.rows('COMMIT');
  const marked = (await marking).length;
  await watch.end();
  return marked;
};
const races = async () => ({ plain: await checkThenDelete(), beforeMark: await beforeMark(), afterMark: await afterMark(), sameMoment: await sameMoment(), lateRecord: await lateRecord(), stoppedCleaner: await stoppedCleaner(), recordFirst: await recordFirst() });

const kinds = async () => {
  const { json, jsonb } = await db.one('SELECT ($1::text)::json::text AS json, ($1::text)::jsonb::text AS jsonb', [BODY]);
  return { same: json === BODY, jsonb, html: (await db.run(`SELECT '<h1>점검 중</h1>'::jsonb`)).ok };
};
const result = await { orders, again, races, kinds }[process.argv[2]]();
await Promise.all([db.end(), other.end()]);
report(result);
