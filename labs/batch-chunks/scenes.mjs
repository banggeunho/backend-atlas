// 묶음을 만들고 여러 연결이 나눠 가져간다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, sleep } from '../tx-common/session.mjs';

const book = openChapter('batch/04-chunks');
const MAKE = book.codeOf('건수로 묶음 만들기');
const TAKE = book.codeOf('빈 프로세스가 묶음 하나 가져가기');
const READ = `SELECT count(*)::int AS n FROM (${book.codeOf('묶음 하나의 주문 읽기').replace('FROM orders', 'FROM skewed').replace(';', '')}) o`;
const DAY = ['2026-12-28T00:00:00+09:00', '2026-12-29T00:00:00+09:00'];
const WORKERS = 4;
const db = await session('main');

const scenes = {
  // 1번 판매자가 70%, 나머지 12명이 2.5%씩이다. 판매자 번호를 넷으로 나눈 나머지로 맡긴다.
  async seller() {
    const rows = await db.rows('SELECT seller_id % $1 AS worker, count(*)::int AS n FROM skewed WHERE paid_at < $2 GROUP BY 1 ORDER BY 2 DESC', [WORKERS, DAY[1]]);
    return rows.map((row) => row.n);
  },
  async chunks() {
    await db.rows(`DROP TABLE IF EXISTS chunks; CREATE TABLE chunks (run_no int, chunk_no int, id_from bigint, id_to bigint, status text DEFAULT 'ready', PRIMARY KEY (run_no, chunk_no))`);
    await db.rows(MAKE.replace('FROM orders', 'FROM skewed'), [7, ...DAY]);
    const sizes = await db.rows('SELECT c.chunk_no, count(*)::int AS n FROM chunks c JOIN skewed s ON s.id BETWEEN c.id_from AND c.id_to AND s.paid_at < $1 GROUP BY 1', [DAY[1]]);
    const workers = await Promise.all(Array.from({ length: WORKERS }, (_, i) => session(`w${i}`)));
    const taken = [];
    const work = async (worker) => {
      let done = 0;
      for (;;) {
        const chunk = await worker.one(TAKE, [7]);
        if (!chunk) return done;
        taken.push(chunk.chunk_no);
        const { n } = await worker.one(READ, [...DAY, chunk.id_from, chunk.id_to]);
        await sleep(n / 50);
        done += n;
      }
    };
    const done = await Promise.all(workers.map(work));
    return { sizes: [...new Set(sizes.map((row) => row.n))], count: sizes.length, done, twice: taken.length - new Set(taken).size };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
