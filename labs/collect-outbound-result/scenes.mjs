// 결과를 줄마다 적는 SQL을 13장의 표와 함께 돌린다.
import { inTransaction, named } from '../dtx-common/databases.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const sql = named(openChapter('data-collection/14-outbound-result').codeOf('줄마다 결과 적기'));
const before = named(openChapter('data-collection/13-outbound-sync').codeOf('있어야 할 값을 적고 하나씩 보내기'));
const take = before.take.replace('AND (done_no', 'AND held_no < want_no AND (done_no');
const db = await session('admin');
await db.rows(`DROP TABLE IF EXISTS outbound, sent_line, batch;
  CREATE TABLE batch (id int PRIMARY KEY, body jsonb, ticket text, due_at timestamptz NOT NULL);
  CREATE TABLE outbound (item_key text PRIMARY KEY, want jsonb NOT NULL, want_no int NOT NULL DEFAULT 2, sent_no int NOT NULL DEFAULT 1, done_no int NOT NULL DEFAULT 1, try_no int NOT NULL DEFAULT 0, held_no int NOT NULL DEFAULT 0,
    reason text, rank int NOT NULL DEFAULT 2, busy_until timestamptz NOT NULL DEFAULT '-infinity', refresh_at timestamptz NOT NULL DEFAULT 'infinity');
  CREATE TABLE sent_line (batch_id int, line_id int, item_key text, try_no int, state text NOT NULL DEFAULT 'sent', reason text, PRIMARY KEY (batch_id, line_id));
  INSERT INTO outbound (item_key, want) VALUES ('cup', '{"price": 1}'), ('flask', '{"price": 1}'), ('plate', '{"price": 1}')`);

const send = async (batch) => {
  const jobs = [];
  await db.rows(`INSERT INTO batch (id, due_at) VALUES ($1, now() + interval '1 hour') ON CONFLICT DO NOTHING`, [batch]);
  for (let job = await db.one(take); job; job = await db.one(take)) {
    jobs.push(job.item_key);
    await db.rows(sql.plan, [batch, jobs.length, job.item_key, job.try_no]);
  }
  return jobs;
};
const settle = (batch, line, state, reason) => inTransaction(db, async () => {
  const row = await db.one(sql.settle, [batch, line, state, reason]);
  if (!row) return 'again';
  if (state === 'done') return (await db.run(before.done, [row.item_key, row.try_no])).count;
  return (await db.run(sql.hold, [row.item_key, row.try_no, reason])).count;
});
const want = (key, price) => db.run(before.want, [key, { price }, 2]);

const due = (batch) => db.rows('UPDATE batch SET due_at = now() WHERE id = $1', [batch]);

const first = await send(1); // cup, flask, plate
// 접수된 묶음은 2분이 지나도 결과를 기다릴 기한까지 다시 나가지 않는다.
await db.rows(sql.accept, [1, new Date(Date.now() + 3_600_000)]);
const waiting = await send(9);
const settled = [await settle(1, 1, 'rejected', '사진 없음'), await settle(1, 2, 'done', null), await settle(1, 2, 'done', null)];
await db.rows('UPDATE outbound SET busy_until = now()');
const early = await db.rows(sql.giveUp); // 기한 전에는 아무 줄도 바꾸지 않는다
await due(1);
const unknown = await db.rows(sql.giveUp);
const second = await send(2); // 거절된 컵은 빠지고, 모르는 접시만 다시 간다
await want('cup', 2);
await db.rows('UPDATE outbound SET busy_until = now()');
const third = await send(3); // 값이 바뀐 컵이 다시 나간다
await want('plate', 5);
await db.rows(`UPDATE outbound SET busy_until = now() WHERE item_key = 'plate'`);
const fourth = await send(4);
const late = await settle(2, 1, 'rejected', '옛 묶음의 거절'); // 새 값을 보낸 뒤 온 앞 묶음의 거절
const plate = await db.one(`SELECT held_no, reason, sent_no FROM outbound WHERE item_key = 'plate'`);
// 같은 값을 두 번 보냈으면, 뒤의 성공을 앞의 거절이 덮지 않는다. 모름으로 적은 줄도 늦은 결과를 받는다.
await want('flask', 7);
const flask = (await send(5)).indexOf('flask') + 1;
await due(5);
await db.rows(sql.giveUp);
await db.rows(`UPDATE outbound SET busy_until = now() WHERE item_key = 'flask'`);
await send(6);
const now = await settle(6, 1, 'done', null);
const old = await settle(5, flask, 'rejected', '앞 전송의 거절');
const { held_no: held } = await db.one(`SELECT held_no FROM outbound WHERE item_key = 'flask'`);
const found = (await db.rows(`SELECT 1 FROM sent_line WHERE batch_id = 5 AND state = 'rejected'`)).length;
// 거절된 것은 새로 고칠 때가 되어도 나가지 않는다.
await db.rows(`UPDATE outbound SET held_no = want_no, refresh_at = now(), busy_until = now()`);
const refresh = await send(7);
await db.end();
report({ early: early.length, first, settled, unknown: unknown.map((row) => row.item_key), second, third, fourth, waiting, late, plate, twice: { old, now, held }, found, refresh });
