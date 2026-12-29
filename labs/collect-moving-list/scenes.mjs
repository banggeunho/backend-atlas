// 조각 여럿이 끝날 때 전체를 끝내는 SQL을 PostgreSQL에서 돌린다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { named } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';

const sql = named(openChapter('data-collection/03-moving-list').codeOf('모든 조각이 끝났을 때만 끝내기'));
const admin = await session('admin');
await admin.rows(`CREATE TABLE IF NOT EXISTS sweep (id int PRIMARY KEY, finished_at timestamptz);
  CREATE TABLE IF NOT EXISTS sweep_part (sweep_id int, part int, turn int NOT NULL DEFAULT 1, done boolean NOT NULL DEFAULT false, PRIMARY KEY (sweep_id, part));`);
const reset = () => admin.rows('TRUNCATE sweep, sweep_part; INSERT INTO sweep VALUES (1); INSERT INTO sweep_part VALUES (1, 1), (1, 2)');
const finished = async () => (await admin.one('SELECT finished_at IS NOT NULL AS yes FROM sweep')).yes;
const workers = [await session('w1'), await session('w2')];

// 두 워커가 마지막 두 조각을 겹쳐서 끝낸다.
const together = async (separate) => {
  await reset();
  await Promise.all(workers.map((db) => db.rows('BEGIN')));
  await Promise.all(workers.map((db, i) => db.rows(sql.finishPart, [1, i + 1, 1])));
  if (separate) {
    await Promise.all(workers.map((db) => db.rows('COMMIT')));
    await Promise.all(workers.map((db) => db.rows(sql.finishSweep, [1])));
  } else {
    await Promise.all(workers.map((db) => db.rows(sql.finishSweep, [1])));
    await Promise.all(workers.map((db) => db.rows('COMMIT')));
  }
  return finished();
};
// 조각만 끝내고 꺼진 뒤 다음 실행이 다시 부른다.
const later = async () => {
  await reset();
  for (const part of [1, 2]) await admin.rows(sql.finishPart, [1, part, 1]);
  const before = await finished();
  await admin.rows(sql.finishSweep, [1]);
  return [before, await finished()];
};
const oneLeft = async () => {
  await reset();
  await admin.rows(sql.finishPart, [1, 1, 1]);
  await admin.rows(sql.finishPart, [1, 2, 0]); // 먼저 맡았던 워커
  await admin.rows(sql.finishSweep, [1]);
  return finished();
};
const result = { together: await together(true), sameTransaction: await together(false), later: await later(), oneLeft: await oneLeft() };
await Promise.all([admin, ...workers].map((db) => db.end()));
report(result);
