// PostgreSQL 옆의 컨테이너 안에서 두 표를 만들고, 원고의 쿼리가 센 값과 계획도 함께 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';
import { prepare, readAs, T1, T2 } from './scenes.mjs';

const main = await session('main');
await prepare(main);
const result = { T1: await T1(main), T2: await T2(main), readAs: await readAs(main) };
try {
  const sql = openChapter('api-contract/03-time').codeOf('서울의 하루를 범위로 묻기');
  result.day = await main.one(sql);
  await main.rows('SET enable_seqscan = off');
  result.plan = (await main.rows(`EXPLAIN ${sql}`)).map((row) => row['QUERY PLAN']).join('\n');
} catch (error) { result.missing = error.message; }
report(result);
process.exit(0);
