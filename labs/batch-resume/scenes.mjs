// 묶음을 처리하다 죽은 뒤 이어서 했을 때, 묶음마다 결과에 몇 번 들어갔는지 센다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('batch/05-resume');
const RETURN = book.codeOf('죽은 실행이 하던 묶음을 되돌리기');
const RESUMABLE = book.codeOf('이어서 해도 되는 실행 찾기');
const CHUNKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const DIED = new Error('강제로 끝남');

const db = await session('batch');
const inTransactionOn = (client, beforeCommit = () => {}) => async (work) => {
  await client.query('BEGIN');
  try {
    const result = await work(client);
    beforeCommit();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
};
const finishWith = async (beforeCommit, client = db.client) =>
  (await book.evaluate('중간 합계와 끝난 표시를 함께 저장하기', { inTransaction: inTransactionOn(client, beforeCommit) }, ['finish'])).finish;
const finish = await finishWith();

const reset = () => db.rows(`DROP TABLE IF EXISTS runs, chunks, chunk_sums, applied, position;
  CREATE TABLE runs (run_no int PRIMARY KEY, job text, target_date date, rule_version int, status text);
  CREATE TABLE chunks (run_no int, chunk_no int, status text DEFAULT 'ready', PRIMARY KEY (run_no, chunk_no));
  CREATE TABLE chunk_sums (run_no int, chunk_no int, seller_id text, amount bigint, PRIMARY KEY (run_no, chunk_no, seller_id));
  CREATE TABLE applied (chunk_no int);
  CREATE TABLE position (chunk_no int); INSERT INTO position VALUES (0)`);
const makeChunks = (run) => db.rows('INSERT INTO chunks SELECT $1, unnest($2::int[])', [run, CHUNKS]);
const timesOf = async (table) => {
  const rows = await db.rows(`SELECT chunk_no, count(*)::int AS n FROM ${table} GROUP BY 1`);
  return CHUNKS.map((no) => rows.find((row) => row.chunk_no === no)?.n ?? 0);
};
const statusOf = async (run, status) => (await db.rows('SELECT chunk_no FROM chunks WHERE run_no = $1 AND status = $2 ORDER BY 1', [run, status])).map((row) => row.chunk_no);
const sums = (amount) => new Map([['가', amount]]);
const take = (run, no) => db.rows(`UPDATE chunks SET status = 'running' WHERE run_no = $1 AND chunk_no = $2`, [run, no]);
// int의 한도를 넘는 합계도 들어가야 한다.
const finishBig = async () => { await makeChunks(3); await take(3, 1); await finish(3, 1, sums(3_000_000_000)); };
const remaining = async (run) => { await db.rows(RETURN, [run]); return statusOf(run, 'ready'); };

const scenes = {
  async order() {
    const save = { result: (no) => db.rows('INSERT INTO applied VALUES ($1)', [no]), position: (no) => db.rows('UPDATE position SET chunk_no = $1', [no]) };
    const separately = (steps) => async (no, dying) => {
      await save[steps[0]](no);
      if (dying) throw DIED;
      await save[steps[1]](no);
    };
    const together = async (no, dying) => {
      await inTransactionOn(db.client, () => { if (dying) throw DIED; })(async () => { await save.result(no); await save.position(no); });
    };
    const run = async (store) => {
      await reset();
      const go = async (dieAt) => {
        const { chunk_no: done } = await db.one('SELECT chunk_no FROM position');
        for (const no of CHUNKS.filter((n) => n > done)) await store(no, no === dieAt);
      };
      await go(7).catch((error) => { if (error !== DIED) throw error; });
      await go();
      return timesOf('applied');
    };
    return { position: await run(separately(['position', 'result'])), result: await run(separately(['result', 'position'])), together: await run(together) };
  },
  // 1~6과 8, 9는 끝났고 7은 처리하던 때에 모두 죽었다.
  async parallel() {
    await reset();
    await makeChunks(1);
    for (const no of [1, 2, 3, 4, 5, 6, 8, 9]) { await take(1, no); await finish(1, no, sums(100)); }
    await take(1, 7);
    const done = await statusOf(1, 'done');
    const plans = {
      largest: CHUNKS.filter((no) => no > Math.max(...done)),
      contiguous: CHUNKS.filter((no) => no > CHUNKS.findIndex((n) => !done.includes(n))),
      table: await remaining(1),
    };
    return Object.values(plans).map((plan) => [
      CHUNKS.filter((no) => !done.includes(no) && !plan.includes(no)).length,
      plan.filter((no) => done.includes(no)).length,
    ]);
  },
  // 커밋 전에 죽음, 커밋 뒤 응답을 잃음, 옛 프로세스가 돌아와 같은 묶음을 끝냄.
  async crash() {
    await reset();
    await makeChunks(1);
    await take(1, 7);
    const dying = await finishWith(() => { throw DIED; });
    await dying(1, 7, sums(100)).catch(() => {});
    const afterCrash = { done: await statusOf(1, 'done'), sums: await timesOf('chunk_sums'), again: (await remaining(1)).includes(7) };
    await take(1, 7);
    await finish(1, 7, sums(100));
    const again = (await remaining(1)).includes(7);
    const old = await session('old');
    await (await finishWith(undefined, old.client))(1, 7, sums(999));
    await old.end();
    return { afterCrash, lostReply: again, amounts: (await db.rows('SELECT amount::int FROM chunk_sums')).map((row) => row.amount) };
  },
  // 수수료를 고친 코드가 옛 실행을 이어서 하면 섞이고, 규칙 버전을 보면 새 실행을 시작한다.
  async changed() {
    await reset();
    await db.rows(`INSERT INTO runs VALUES (1, 'settlement', '2026-12-28', 1, 'failed')`);
    await makeChunks(1);
    for (const no of CHUNKS.slice(0, 6)) { await take(1, no); await finish(1, no, sums(100)); }
    const found = async (version) => (await db.rows(RESUMABLE, ['2026-12-28', version])).map((row) => row.run_no);
    const candidates = { same: await found(1), changed: await found(2) };
    const total = async (run) => (await db.one('SELECT sum(amount)::int AS n FROM chunk_sums WHERE run_no = $1', [run])).n;
    for (const no of await remaining(1)) { await take(1, no); await finish(1, no, sums(50)); }
    await makeChunks(2);
    for (const no of await remaining(2)) { await take(2, no); await finish(2, no, sums(50)); }
    await db.rows(`INSERT INTO runs VALUES (2, 'settlement', '2026-12-28', 1, 'done')`);
    candidates.replaced = await found(1);
    await finishBig();
    return { candidates, mixed: await total(1), fresh: await total(2) };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
