// 같은 변화를 고친 때로 찾는 방법과 변경 로그로 읽는 방법으로 받아 무엇을 보는지 견준다. PostgreSQL 19의 논리 디코딩을 쓴다.
import { readChanges } from '../flow-common/changes.mjs';
import { withSource } from '../flow-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/02-change-log');
const POLL = book.codeOf('고친 때로 찾기');
const SLOT = book.codeOf('변경 로그에서 읽을 자리 만들기');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TABLE = "CREATE TABLE orders (id bigint PRIMARY KEY, status text NOT NULL, amount int NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())";
const touch = (id, status) => `UPDATE orders SET status = '${status}', updated_at = now() WHERE id = ${id}`;

export const T1 = () => withSource(async (db) => {
  db.run(TABLE);
  db.run("INSERT INTO orders SELECT g, '접수', 100 FROM generate_series(1, 4) AS g");
  db.run(SLOT);
  const [cursor] = db.one('SELECT max(updated_at) FROM orders');
  // 먼저 시작했지만 첫 번째로 찾은 뒤에야 끝나는 트랜잭션. 고친 때는 시작한 때로 적힌다
  const slow = db.later(['BEGIN', touch(4, '취소'), 'SELECT pg_sleep(2)', 'COMMIT']);
  await pause(700);
  for (const status of ['결제', '배송']) db.run(touch(1, status));
  db.run('DELETE FROM orders WHERE id = 2');
  db.run("UPDATE orders SET status = '환불' WHERE id = 3");
  const poll = (since) => db.rows(POLL.replace('$1', `'${since}'`));
  const first = poll(cursor);
  const next = first.map((row) => row.at(-1)).sort().at(-1);
  await slow;
  const seen = [...first, ...poll(next)];
  const log = readChanges(db, 'search_feed');
  const byPoll = (id) => seen.filter((row) => Number(row[0]) === id).map((row) => row[1]).join(' → ') || '못 봄';
  const byLog = (id) => log.filter((change) => change.row.id === id).map((change) => (change.kind === 'DELETE' ? '지움' : change.row.status)).join(' → ') || '못 봄';
  return [['사이에 두 번 바뀜', 1], ['지워짐', 2], ['고친 때를 안 고침', 3], ['늦게 끝난 트랜잭션', 4]].map(([label, id]) => [label, byPoll(id), byLog(id)]);
});

export const T2 = () => withSource(async (db) => {
  const { applyChange } = await book.evaluate('더 새 변경만 덮어쓰기', {}, ['applyChange']);
  db.run(TABLE);
  db.run(SLOT);
  for (const id of [1, 2, 3]) db.run(`INSERT INTO orders VALUES (${id}, '접수', 100)`);
  db.run(touch(1, '결제'));
  const added = { count: 0 };
  const rows = new Map();
  let backward = 0;
  const receive = () => readChanges(db, 'search_feed').forEach((change) => {
    if (change.kind === 'INSERT') added.count += 1;
    const old = rows.get(change.row.id);
    applyChange(rows, { ...change, lsn: BigInt(`0x${change.lsn.split('/').map((part) => part.padStart(8, '0')).join('')}`) });
    if (old && rows.get(change.row.id).lsn < old.lsn) backward += 1;
  });
  receive();
  const once = [added.count, rows.size];
  receive();
  if (backward) throw new Error('옛 변경이 새 상태를 덮음');
  return [['들어올 때마다 1을 더함', `${once[0]}건`, `${added.count}건`], ['번호마다 더 새것만 덮음', `${once[1]}건`, `${rows.size}건`]];
});
/** 따로 저장된 긴 글을 고치지 않으면 새 값 대신 표시만 온다 */
export const untouchedLong = () => withSource(async (db) => {
  db.run("CREATE TABLE products (id int PRIMARY KEY, price int, story text); ALTER TABLE products ALTER story SET STORAGE EXTERNAL; INSERT INTO products VALUES (1, 100, repeat('가', 5000))");
  db.run(SLOT);
  db.run('UPDATE products SET price = 200 WHERE id = 1');
  return db.rows("SELECT data FROM pg_logical_slot_peek_changes('search_feed', NULL, NULL) WHERE data LIKE 'table%'").join();
});
