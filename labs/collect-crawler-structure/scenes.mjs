// 대기열의 SQL을 PostgreSQL에서 여러 연결로 돌린다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { named } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';

const sql = named(openChapter('data-collection/06-crawler-structure').codeOf('넣고, 하나 고르고, 다음 때를 적기'));
const admin = await session('admin');
await admin.rows(`DROP TABLE IF EXISTS page; CREATE TABLE page (url text PRIMARY KEY, host text NOT NULL, turn int NOT NULL DEFAULT 0,
  every_days int NOT NULL DEFAULT 1, next_at timestamptz NOT NULL DEFAULT now(), last_ok_at timestamptz)`);
const workers = await Promise.all([1, 2, 3, 4].map((i) => session(`w${i}`)));
const urls = Array.from({ length: 20 }, (_, i) => `https://ra.example/item/${i}`);

// 넷이 같은 주소 스무 개를 함께 넣고, 함께 가져간다.
await Promise.all(workers.map(async (db) => { for (const url of urls) await db.rows(sql.addPage, [url, 'ra']); }));
const { rows } = await admin.one('SELECT count(*)::int AS rows FROM page');
const taken = (await Promise.all(workers.map(async (db) => {
  const got = [];
  for (let page = await db.one(sql.takePage, ['ra']); page; page = await db.one(sql.takePage, ['ra'])) got.push(page);
  return got;
}))).flat();
// 첫 주소를 맡은 워커가 꺼졌다고 보고 10분을 앞당긴다.
const [lost] = taken;
await admin.rows('UPDATE page SET next_at = clock_timestamp() WHERE url = $1', [lost.url]);
const again = await admin.one(sql.takePage, ['ra']);
const late = (await admin.run(sql.donePage, [lost.url, lost.turn, 3])).count;
const done = (await admin.run(sql.donePage, [again.url, again.turn, 3])).count;
const twice = (await admin.run(sql.donePage, [again.url, again.turn, 6])).count;
const { days } = await admin.one(`SELECT round(extract(epoch FROM next_at - clock_timestamp()) / 86400)::int AS days FROM page WHERE url = $1`, [lost.url]);
await Promise.all([admin, ...workers].map((db) => db.end()));
report({ rows, taken: taken.length, different: new Set(taken.map((page) => page.url)).size, again: again.url === lost.url, late, done, twice, days });
