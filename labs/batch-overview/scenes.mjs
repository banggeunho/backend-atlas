// 정산을 네 곳에서 끊고 같은 명령을 다시 실행한다. 뒤 장의 코드를 그대로 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const chunks = openChapter('batch/04-chunks');
const resume = openChapter('batch/05-resume');
const verify = openChapter('batch/10-verify');
const SPLIT = chunks.codeOf('건수로 묶음 만들기');
const TAKE = chunks.codeOf('빈 프로세스가 묶음 하나 가져가기');
const RESET = resume.codeOf('죽은 실행이 하던 묶음을 되돌리기');
const PUBLISH = verify.codeOf('공개할 실행 바꾸기');
const READ = verify.codeOf('공개된 결과만 읽기');
const DAY = ['2026-12-28', '2026-12-28T00:00:00+09:00', '2026-12-29T00:00:00+09:00'];
const watch = await session('watch');

const prepare = () => watch.rows(`DROP TABLE IF EXISTS orders, runs, chunks, chunk_sums, settlements, published;
  CREATE TABLE orders AS SELECT n * 2 AS id, 's' || (n - 1) / 2500 AS seller_id, 10 AS amount, '2026-12-28T09:00:00+09:00'::timestamptz + n * interval '1 second' AS paid_at FROM generate_series(1, 10000) n;
  -- 번호는 사이에 있지만 다음 날 결제된 주문. 묶음을 읽을 때도 구간을 지켜야 빠진다.
  INSERT INTO orders SELECT n * 200 + 1, 's0', 10, '2026-12-29T01:00:00+09:00' FROM generate_series(1, 90) n;
  CREATE TABLE runs (run_no int GENERATED ALWAYS AS IDENTITY (START WITH 8), target_date date UNIQUE, status text);
  CREATE TABLE chunks (run_no int, chunk_no int, id_from int, id_to int, status text DEFAULT 'ready', PRIMARY KEY (run_no, chunk_no));
  CREATE TABLE chunk_sums (run_no int, chunk_no int, seller_id text, amount int);
  CREATE TABLE settlements (run_no int, settle_date date, seller_id text, amount int, UNIQUE (run_no, settle_date, seller_id));
  CREATE TABLE published (settle_date date PRIMARY KEY, run_no int);
  INSERT INTO settlements SELECT 7, '2026-12-28', 's' || n, 1 FROM generate_series(0, 3) n;
  INSERT INTO published VALUES ('2026-12-28', 7)`);

// 정산 한 번. cut과 같은 이름의 자리에 닿으면 연결이 끊긴다.
const settle = async (cut) => {
  const db = await session('settle');
  const at = async (place) => {
    if (place !== cut) return;
    await watch.rows('SELECT pg_terminate_backend($1)', [db.pid]);
    throw new Error('끊김');
  };
  const inTransaction = async (work) => {
    await db.rows('BEGIN');
    const result = await work({ query: (sql, params) => db.client.query(sql, params) });
    await db.rows('COMMIT');
    return result;
  };
  await db.rows(`INSERT INTO runs (target_date, status) VALUES ($1, 'running') ON CONFLICT DO NOTHING`, [DAY[0]]);
  const { run_no: run } = await db.one('SELECT run_no FROM runs WHERE target_date = $1', [DAY[0]]);
  if ((await db.rows('SELECT 1 FROM published WHERE settle_date = $1 AND run_no = $2', [DAY[0], run])).length > 0) return 0;
  await at('split');
  const { n } = await db.one('SELECT count(*)::int AS n FROM chunks WHERE run_no = $1', [run]);
  if (n === 0) await db.rows(SPLIT, [run, DAY[1], DAY[2]]);
  await db.rows(RESET, [run]);
  let done = 0;
  for (let [chunk] = await db.rows(TAKE, [run]); chunk; [chunk] = await db.rows(TAKE, [run])) {
    const rows = await db.rows('SELECT seller_id, sum(amount)::int AS amount FROM orders WHERE id BETWEEN $1 AND $2 AND paid_at >= $3 AND paid_at < $4 GROUP BY 1', [chunk.id_from, chunk.id_to, DAY[1], DAY[2]]);
    const { finish } = await resume.evaluate('중간 합계와 끝난 표시를 함께 저장하기', { inTransaction: (work) => inTransaction(async (tx) => {
      const result = await work(tx);
      if (chunk.chunk_no === (cut === 'chunk' ? 3 : -1)) await at('chunk');
      return result;
    }) }, ['finish']);
    await finish(run, chunk.chunk_no, new Map(rows.map((row) => [row.seller_id, row.amount])));
    done += 1;
  }
  await inTransaction(async (tx) => {
    await tx.query('DELETE FROM settlements WHERE run_no = $1', [run]);
    await tx.query('INSERT INTO settlements SELECT $1, $2, seller_id, sum(amount) FROM chunk_sums WHERE run_no = $1 GROUP BY seller_id', [run, DAY[0]]);
  });
  const { same } = await db.one(`SELECT NOT EXISTS (SELECT 1 FROM (SELECT seller_id, amount FROM settlements WHERE run_no = $1) s
    FULL JOIN (SELECT seller_id, sum(amount) AS amount FROM orders WHERE paid_at >= $2 AND paid_at < $3 GROUP BY 1) o USING (seller_id) WHERE s.amount IS DISTINCT FROM o.amount) AS same`, [run, DAY[1], DAY[2]]);
  if (!same) throw new Error('원본과 다름');
  await at('publish');
  await db.rows(PUBLISH, [DAY[0], run]);
  await at('after');
  await db.end();
  return done;
};
const seen = async () => (await watch.rows(READ, [DAY[0]])).map((row) => row.amount).join();
const RIGHT = '25000,25000,25000,25000';
const nameOf = (amounts) => ({ '1,1,1,1': '앞의 결과', [RIGHT]: '새 결과' })[amounts] ?? amounts;

const rows = [];
for (const cut of ['split', 'chunk', 'publish', 'after']) {
  await prepare();
  const error = await settle(cut).then(() => null, (reason) => reason);
  if (error?.message !== '끊김') throw error ?? new Error('끊기지 않음');
  const screen = nameOf(await seen());
  const again = await settle();
  rows.push([screen, `${again}개`, (await seen()) === RIGHT ? '맞음' : await seen()]);
}
report(rows);
process.exit(0);
