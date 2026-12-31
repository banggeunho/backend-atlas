// 확인할 차례의 표에서 두 워커가 겹치지 않게 집고, 답을 못 받은 것만 차례를 당긴다.
import { named } from '../dtx-common/databases.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const code = openChapter('data-collection/16-design-practice').codeOf('다음에 확인할 상품 집기');
const at = code.indexOf('-- nextKeys');
const sql = named(code.slice(at));
const [a, b] = [await session('a'), await session('b')];
await a.rows(`DROP TABLE IF EXISTS check_plan; ${code.slice(0, at)}`);
await a.rows(`INSERT INTO check_plan SELECT 'na', 'p' || i, CASE WHEN i <= 2 THEN interval '1 hour' ELSE interval '8 hour' END, clock_timestamp() - (10 - i) * interval '1 min' FROM generate_series(1, 5) AS i;
  INSERT INTO check_plan VALUES ('ga', 'g1', '1 hour', '-infinity')`);
const keys = (rows) => rows.map((row) => row.product_key).sort();
await a.rows('BEGIN');
const first = keys(await a.rows(sql.nextKeys, ['na', 2]));
const second = keys(await b.rows(sql.nextKeys, ['na', 2]));
await a.rows('COMMIT');
const third = keys(await a.rows(sql.nextKeys, ['na', 2]));
// p1과 p3은 답을 못 받았다. p5는 다른 워커가 다시 집은 뒤라 옛 워커가 당기지 못한다.
await a.rows(`UPDATE check_plan SET try_no = 2 WHERE product_key = 'p5'`);
for (const key of ['p1', 'p3', 'p5']) await a.rows(sql.sooner, ['na', key, 1, '15 min']);
const waits = await a.rows(`SELECT product_key, round(extract(epoch FROM due_at - clock_timestamp()) / 60)::int AS min FROM check_plan WHERE vendor = 'na' ORDER BY product_key`);
await Promise.all([a.end(), b.end()]);
report({ first, second, third, waits: waits.map((row) => row.min) });
