// 옛 행의 새 컬럼을 채우는 동안 손님이 값을 고친다. 컨테이너 안에서 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const [scene] = process.argv.slice(2);
const db = await session('filler');
const book = openChapter('data-split/08-backfill');
const ROWS = 200_000;
const { fillBatch } = await book.evaluate('한 묶음 채우고 자리 옮기기', {}, ['fillBatch']);

const fill = async (rows) => {
  await db.rows('DROP TABLE IF EXISTS item, backfill');
  await db.rows('CREATE TABLE item (id int PRIMARY KEY, weight_kg int NOT NULL, weight_g int, note text NOT NULL) WITH (autovacuum_enabled = off)');
  await db.rows(`INSERT INTO item SELECT i, 2, NULL, repeat('n', 60) FROM generate_series(1, ${rows}) i`);
  await db.rows('VACUUM (ANALYZE, FREEZE) item');
  await db.rows(`CREATE TABLE backfill (name text PRIMARY KEY, last_id bigint NOT NULL)`);
  await db.rows(`INSERT INTO backfill VALUES ('weight_g', 0)`);
};
const both = (client, grams) => client.query('UPDATE item SET weight_kg = $1, weight_g = $2 WHERE id = 1', [Math.ceil(grams / 1000), grams]);
const oldCode = (client, grams) => client.query('UPDATE item SET weight_kg = $1 WHERE id = 1', [grams / 1000]);
const row = () => db.one('SELECT weight_kg AS kg, weight_g AS g FROM item WHERE id = 1');

const scenes = {
  // 읽고 나서 쓰기 전에 손님이 3kg으로 고친다
  race: async () => {
    const read = () => db.one('SELECT id, weight_kg AS kg FROM item WHERE id = 1');
    const write = { plain: '', empty: 'AND weight_g IS NULL', same: 'AND weight_kg = $3' };
    const seen = {};
    for (const [name, change, how] of [['plain', both, 'plain'], ['empty', both, 'empty'], ['same', both, 'same']]) {
      await fill(1);
      const got = await read();
      await change(db.client, 3000);
      await db.rows(`UPDATE item SET weight_g = $2 WHERE id = $1 ${write[how]}`, [got.id, got.kg * 1000, ...(how === 'same' ? [got.kg] : [])]);
      seen[name] = await row();
    }
    // 한 문장으로 채우는 동안 손님의 수정이 아직 커밋되지 않았다
    await fill(1);
    const [member, watch] = [await session('member'), await session('watch')];
    await member.rows('BEGIN');
    await both(member.client, 3000);
    const filling = fillBatch(db.client, 100);
    await waitBlocked(watch, db.pid);
    await member.rows('COMMIT');
    await filling;
    seen.statement = await row();
    await Promise.all([member.end(), watch.end()]);
    // 옛 코드가 남아 있을 때 채우면 그 뒤의 수정이 어긋난다
    await fill(1);
    await fillBatch(db.client, 100);
    await oldCode(db.client, 3000);
    seen.early = await row();
    const count = async () => (await db.client.query(book.codeOf('다 채웠는지, 서로 맞는지 세기'))).rows[0];
    seen.found = await count();
    // 옛 코드가 사라진 뒤 처음부터 다시 훑으면 어긋난 것도 고친다
    await db.rows('UPDATE backfill SET last_id = 0');
    await fillBatch(db.client, 100);
    seen.mended = await row();
    // 2kg을 읽은 뒤 1,200g으로 고쳤다. 올림한 kg은 그대로 2다
    await fill(1);
    const got = await read();
    await both(db.client, 1200);
    await db.rows(`UPDATE item SET weight_g = $2 WHERE id = $1 ${write.same}`, [got.id, got.kg * 1000, got.kg]);
    seen.coarse = { ...await row(), ...await count() };
    return seen;
  },
  // 파일의 크기와 WAL
  cost: async () => {
    const seen = {};
    const measure = async (work) => {
      const before = Number((await db.one(`SELECT pg_relation_size('item') AS n`)).n);
      await db.rows('CHECKPOINT');
      const { at } = await db.one('SELECT pg_current_wal_insert_lsn() AS at');
      await work();
      return { grown: Number((await db.one(`SELECT pg_relation_size('item') AS n`)).n) / before, walMB: Number((await db.one('SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), $1) AS n', [at])).n) / 1e6 };
    };
    const batches = async () => { let done; do { done = await fillBatch(db.client, 5000); await db.rows('VACUUM item'); } while (done); };
    await fill(ROWS); seen.once = await measure(() => db.rows('UPDATE item SET weight_g = weight_kg * 1000'));
    await fill(ROWS); seen.batches = await measure(batches);
    return seen;
  },
  // 도중에 끊겨도 이어서 채우고, 두 개가 함께 돌아도 한 번씩만 채운다
  resume: async () => {
    await fill(20_000);
    const first = await session('first');
    for (let i = 0; i < 3; i += 1) await fillBatch(first.client, 2000);
    await first.rows('BEGIN'); await fillBatch(first.client, 2000);
    await db.rows('SELECT pg_terminate_backend($1, 5000)', [first.pid]);
    const cut = await db.one('SELECT last_id::int AS at, (SELECT count(*)::int FROM item WHERE weight_g IS NOT NULL) AS filled FROM backfill');
    const workers = await Promise.all(['a', 'b'].map((name) => session(name)));
    await Promise.all(workers.map(async (one) => { while (await fillBatch(one.client, 2000)); }));
    await Promise.all(workers.map((one) => one.end()));
    const after = await db.one('SELECT last_id::int AS at, (SELECT count(*)::int FROM item WHERE weight_g = 2000) AS filled FROM backfill');
    return { cut, after, check: (await db.client.query(book.codeOf('다 채웠는지, 서로 맞는지 세기'))).rows[0] };
  },
};
report(await scenes[scene]());
await db.end();
