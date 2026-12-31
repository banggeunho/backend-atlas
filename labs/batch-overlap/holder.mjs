// 시작을 막는 표시를 쥐고, 연결이 끊겨도 계속 일하는 정산.
import { session, sleep } from '../tx-common/session.mjs';

const [, , method] = process.argv;
const HOLD = {
  session: 'SELECT pg_advisory_lock(28)',
  lease: `INSERT INTO leases VALUES (28, clock_timestamp() + interval '2 seconds')`,
  runs: `INSERT INTO runs (job, target_date, status) VALUES ('settlement', '2026-12-28', 'running')`,
};
const lock = await session(`holder-${method}`);
const work = await session(`worker-${method}`);
await lock.rows(HOLD[method]);
await work.rows('INSERT INTO beats VALUES (0)');
for (;;) {
  await work.rows('INSERT INTO beats VALUES (1)');
  await sleep(50);
}
