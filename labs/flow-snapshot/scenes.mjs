// 주문 1,000건을 다른 곳으로 처음 옮기는 동안 원본을 계속 바꾼다. 복사와 로그를 잇는 네 가지 방법의 결과를 견준다.
import { readChanges } from '../flow-common/changes.mjs';
import { withSource } from '../flow-common/pg.mjs';

const TABLE = "CREATE TABLE orders (id bigint PRIMARY KEY, status text NOT NULL)";
const SLOT = "SELECT pg_create_logical_replication_slot('feed', 'test_decoding')";
const copy = (db, snapshot) => db.rows(snapshot
  ? `BEGIN ISOLATION LEVEL REPEATABLE READ; SET TRANSACTION SNAPSHOT '${snapshot}'; SELECT id, status FROM orders ORDER BY id; COMMIT`
  : 'SELECT id, status FROM orders ORDER BY id').map(([id, status]) => [Number(id), status]);
/** 옮기는 사이에 생기는 일: 상태 바뀜, 지움, 새 주문 */
const busy = (db) => {
  db.run("UPDATE orders SET status = '결제' WHERE id <= 50");
  db.run("UPDATE orders SET status = '배송' WHERE id <= 50");
  db.run('DELETE FROM orders WHERE id BETWEEN 51 AND 70');
  db.run("INSERT INTO orders SELECT g, '접수' FROM generate_series(1001, 1030) AS g");
};
const seven = (rows) => rows.get(7);
const replay = (rows, changes, seen) => changes.forEach(({ kind, row }) => {
  if (kind === 'DELETE') rows.delete(row.id);
  else rows.set(row.id, row.status);
  if (seven(rows) !== seen.at(-1)) seen.push(seven(rows));
});
const differ = (db, rows) => {
  const source = new Map(copy(db));
  return [...new Set([...source.keys(), ...rows.keys()])].filter((id) => source.get(id) !== rows.get(id)).length;
};
const WAYS = {
  '복사한 뒤 로그를 켬': async (db) => {
    const rows = new Map(copy(db));
    busy(db);
    db.run(SLOT);
    return { rows };
  },
  '로그를 켠 뒤 복사': async (db) => {
    db.run(SLOT);
    busy(db);
    return { rows: new Map(copy(db)) };
  },
  '로그를 켠 순간의 모습을 복사': async (db) => {
    const slot = await db.exported('feed');
    busy(db);
    const rows = new Map(copy(db, slot.snapshot));
    await slot.close();
    return { rows };
  },
};
const move = (way) => withSource(async (db) => {
  db.run(TABLE);
  db.run("INSERT INTO orders SELECT g, '접수' FROM generate_series(1, 1000) AS g");
  const { rows } = await WAYS[way](db);
  const seen = [seven(rows)];
  const copied = rows.size;
  db.run("UPDATE orders SET status = '취소' WHERE id = 900");
  const changes = readChanges(db, 'feed');
  replay(rows, changes, seen);
  return { copied, changes: changes.length, differ: differ(db, rows), seen: seen.join(' → ') };
});
let once;
const all = () => { once ??= (async () => { const out = []; for (const way of Object.keys(WAYS)) out.push([way, await move(way)]); return out; })(); return once; };
export const T1 = async () => (await all()).map(([way, got]) => [way, `${got.copied.toLocaleString('en-US')}줄`, `${got.changes}개`, `${got.differ}줄`]);
export const T2 = async () => (await all()).slice(1).map(([way, got]) => [way, got.seen]);
