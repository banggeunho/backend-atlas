// 같은 신고가 나오는 까닭을 하나씩 만들어 진단 조회를 실행하고, 다시 실행하는 방법마다 결과를 견준다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const codeOf = (path, title) => openChapter(`batch/${path}`).codeOf(title);
const LOOK = codeOf('17-diagnosis', '어제 정산이 어디까지 왔는지 보기');
const BAD = codeOf('17-diagnosis', '남은 묶음에서 틀린 주문 찾기');
const UNKNOWN = codeOf('17-diagnosis', '모르고 빠진 금액이 있는지 보기');
const PAYABLE = codeOf('17-diagnosis', '지급해도 되는 판매자만 읽기');
const SPLIT = codeOf('04-chunks', '건수로 묶음 만들기');
const TAKE = codeOf('04-chunks', '빈 프로세스가 묶음 하나 가져가기');
const RESET = codeOf('05-resume', '죽은 실행이 하던 묶음을 되돌리기');
const ONE_RUNNING = codeOf('08-overlap', '끝나지 않은 실행만 하나로 막기');
const CLAIM = codeOf('08-overlap', '시작을 알리고 실행 번호 받기');
const PUBLISH = codeOf('10-verify', '공개할 실행 바꾸기');
const DAY = '2026-12-28';
const RANGE = ['2026-12-28T00:00:00+09:00', '2026-12-29T00:00:00+09:00'];
const db = await session('batch');

const inTransaction = async (work) => {
  await db.rows('BEGIN');
  const result = await work(db.client);
  await db.rows('COMMIT');
  return result;
};
const { finish } = await openChapter('batch/05-resume').evaluate('중간 합계와 끝난 표시를 함께 저장하기', { inTransaction }, ['finish']);

const prepare = () => db.rows(`DROP TABLE IF EXISTS orders, runs, chunks, chunk_sums, settlements, published, failed_orders;
  CREATE TABLE orders AS SELECT n AS id, 's' || (n - 1) / 2500 AS seller_id, 10 AS amount, 0.1 AS fee_rate, '2026-12-28T09:00:00+09:00'::timestamptz + n * interval '1 second' AS paid_at FROM generate_series(1, 10000) n;
  CREATE TABLE runs (run_no int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, job text, target_date date, status text, generation int NOT NULL DEFAULT 1, started_by text, heartbeat_at timestamptz DEFAULT now());
  CREATE TABLE chunks (run_no int, chunk_no int, id_from int, id_to int, status text DEFAULT 'ready', PRIMARY KEY (run_no, chunk_no));
  CREATE TABLE chunk_sums (run_no int, chunk_no int, seller_id text, amount int, PRIMARY KEY (run_no, chunk_no, seller_id));
  CREATE TABLE settlements (run_no int, settle_date date, seller_id text, amount int, UNIQUE (run_no, settle_date, seller_id));
  CREATE TABLE published (settle_date date PRIMARY KEY, run_no int);
  CREATE TABLE failed_orders (run_no int, order_id int, seller_id text, amount int, reason text, PRIMARY KEY (run_no, order_id));
  ${ONE_RUNNING}`);

const begin = async (range = RANGE) => {
  const [{ run_no: run }] = await db.rows(CLAIM, [DAY, `lab-${Math.random()}`]);
  await db.rows(SPLIT, [run, ...range]);
  return run;
};
const setStatus = (run, status) => db.rows('UPDATE runs SET status = $2, heartbeat_at = now() WHERE run_no = $1', [run, status]);

const sumsOf = async (run, { id_from: from, id_to: to }) => {
  const rows = await db.rows(`SELECT seller_id, sum(amount - trunc(amount * fee_rate))::int AS amount, bool_or(fee_rate IS NULL) AS bad FROM orders o
    WHERE id BETWEEN $2 AND $3 AND paid_at >= $4 AND paid_at < $5 AND NOT EXISTS (SELECT 1 FROM failed_orders f WHERE f.run_no = $1 AND f.order_id = o.id) GROUP BY 1`, [run, from, to, ...RANGE]);
  return rows.some((row) => row.bad) ? null : new Map(rows.map((row) => [row.seller_id, row.amount]));
};
// limit만큼 묶음을 가져간다. 틀린 주문이 든 묶음은 끝나지 않은 채로 남는다.
const work = async (run, limit = Infinity) => {
  let tried = 0;
  while (tried < limit) {
    const [chunk] = await db.rows(TAKE, [run]);
    if (!chunk) break;
    tried += 1;
    const sums = await sumsOf(run, chunk);
    if (sums) await finish(run, chunk.chunk_no, sums);
  }
  return tried;
};
const allDone = async (run) => (await db.rows(`SELECT 1 FROM chunks WHERE run_no = $1 AND status <> 'done'`, [run])).length === 0;
const differing = (run) => db.rows(UNKNOWN, [run, ...RANGE]);
const close = async (run, skipped = '') => {
  if (!await allDone(run)) return setStatus(run, 'failed');
  await db.rows('INSERT INTO settlements SELECT run_no, $2, seller_id, sum(amount) FROM chunk_sums WHERE run_no = $1 AND seller_id <> $3 GROUP BY 1, 3', [run, DAY, skipped]);
  if ((await differing(run)).length > 0) return setStatus(run, 'rejected');
  await db.rows(PUBLISH, [DAY, run]);
  return setStatus(run, 'done');
};
const spoil = () => db.rows('UPDATE orders SET fee_rate = NULL WHERE id = 7500');

const causes = {
  async neverStarted() {},
  async emptyRange() { await close(await begin([RANGE[0], RANGE[0]])); },
  async died() { await work(await begin(), 4); await db.rows(`UPDATE runs SET heartbeat_at = now() - interval '3 hours'`); },
  async slow() { await work(await begin(), 6); },
  async badOrder() { await spoil(); const run = await begin(); await work(run); await close(run); },
  async differs() { const run = await begin(); await work(run); await close(run, 's3'); },
  async fine() { const run = await begin(); await work(run); await close(run); },
};
const move = async (run, stuck) => {
  const found = await db.rows(BAD, [stuck, ...RANGE]);
  await db.rows(`INSERT INTO failed_orders SELECT $1, id, seller_id, amount, '수수료율이 빔' FROM orders WHERE id = ANY($2)`, [run, found.map((row) => row.id)]);
  return found.map((row) => [row.chunk_no, row.id]);
};
const resume = async (stuck) => { await setStatus(stuck, 'running'); await db.rows(RESET, [stuck]); return stuck; };
const ways = { resume: [resume, false], fresh: [() => begin(), false], movedFresh: [() => begin(), true], movedResume: [resume, true] };

const scenes = {
  async look() {
    const rows = [];
    for (const cause of Object.values(causes)) {
      await prepare();
      await cause();
      rows.push((await db.rows(LOOK, [DAY])).map((row) => ({ ...row, hours: row.silent.hours ?? 0 })));
    }
    return rows;
  },
  // 한 판매자가 모자라고 다른 판매자가 그만큼 많으면 합계는 같지만 두 줄이 나온다.
  async offset() {
    await prepare();
    const run = await begin();
    await work(run);
    await close(run);
    await db.rows(`UPDATE settlements SET amount = amount + CASE seller_id WHEN 's0' THEN -100 WHEN 's1' THEN 100 ELSE 0 END`);
    return (await differing(run)).map((row) => row.seller_id).sort();
  },
  // 수수료율이 빈 주문을 수수료 0원으로 정산했으면 금액이 같아 보여도 드러나야 한다.
  async noRate() {
    await prepare();
    const run = await begin();
    await work(run);
    await close(run);
    await db.rows(`UPDATE settlements SET amount = amount + (SELECT trunc(amount * fee_rate) FROM orders WHERE id = 7500) WHERE seller_id = 's2'`);
    await spoil();
    return (await differing(run)).map((row) => row.seller_id);
  },
  async again() {
    const rows = [];
    for (const [start, moved] of Object.values(ways)) {
      await prepare();
      await causes.badOrder();
      const run = await start(1);
      const found = moved ? await move(run, 1) : [];
      const tried = await work(run);
      await close(run);
      rows.push({ tried, published: (await db.rows('SELECT 1 FROM published WHERE run_no = $1', [run])).length, found, held: await db.rows('SELECT seller_id, amount FROM failed_orders'), paid: (await db.rows(PAYABLE, [DAY])).map((row) => [row.seller_id, row.amount]).sort() });
    }
    return rows;
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
