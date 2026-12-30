// PostgreSQL 옆에서 실수 넷과 자리를 나누는 세 방법을 본다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';
import { found, memoryRepo, pgRepo, SCHEMA, SLIPS, TABLES } from './scenes.mjs';

const book = openChapter('code-structure/11-db-test');
const [template, , clone] = book.codeOf('틀을 만들고 일꾼마다 하나씩').split(/^-- .*\n/m).slice(1);
const { inRollback } = await book.evaluate('되돌리기로 감싸기', {}, ['inRollback']);
const main = await session('main');
await main.rows(template);
const shaping = await session('shaping', { database: 'shop_template' });
await shaping.rows(SCHEMA);
await shaping.end();
await main.rows(clone);
const [a, b] = [await session('a', { database: 'shop_test_1' }), await session('b', { database: 'shop_test_1' })];
await a.rows("INSERT INTO customer VALUES (1, 'kim'), (2, 'lee')");

const T1 = [];
for (const [label, work] of SLIPS) T1.push([label, await found(memoryRepo(), work), await found(pgRepo(a.rows), work)]);
await a.rows(`TRUNCATE ${TABLES}`);

const fill = (db) => db.rows("INSERT INTO customer VALUES (1, 'kim')");
const timed = async (work) => { const at = performance.now(); for (let i = 0; i < 100; i += 1) await work(i); return Math.round(performance.now() - at); };
const ms = {
  rollback: await timed(() => inRollback(a.client, () => fill(a))),
  truncate: await timed(async () => { await fill(a); await a.rows(`TRUNCATE ${TABLES}`); }),
  clone: await timed(async () => { await main.rows('CREATE DATABASE once TEMPLATE shop_template'); await main.rows('DROP DATABASE once'); }),
};
// 되돌리기: 다른 연결은 못 보고, 같은 값을 쓰면 기다린다. 순번은 되돌아가지 않는다.
const seen = {};
await inRollback(a.client, async () => {
  await fill(a);
  seen.other = (await b.rows('SELECT * FROM customer')).length;
  const waiting = b.run("INSERT INTO customer VALUES (2, 'kim')");
  await waitBlocked(main, b.pid);
  seen.waited = true;
  setTimeout(() => {}, 0);
  seen.after = waiting;
});
seen.after = (await seen.after).ok;
await inRollback(a.client, () => a.rows("INSERT INTO audit (note) VALUES ('x')"));
seen.next = (await a.one("INSERT INTO audit (note) VALUES ('x') RETURNING id")).id;
await Promise.all([a.end(), b.end()]);
report({ T1, ms, seen });
await main.end();
