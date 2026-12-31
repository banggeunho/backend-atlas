// 데이터베이스 둘을 두 샤드로 삼아 칸 하나를 옮긴다. 컨테이너 안에서 쓴다. 사용: node moving.mjs <장면>
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const [scene] = process.argv.slice(2);
const SLOT = 417;
const main = await session('main');
for (const name of ['a', 'b']) { await main.rows(`DROP DATABASE IF EXISTS shard_${name}`); await main.rows(`CREATE DATABASE shard_${name}`); }
const shard = (name, who) => session(who, { database: `shard_${name}` });
const [a, b] = [await shard('a', 'mover'), await shard('b', 'mover')];
for (const one of [a, b]) {
  await one.rows('CREATE TABLE orders (order_no text PRIMARY KEY, slot int NOT NULL, member_id int NOT NULL)');
  await one.rows('CREATE TABLE slot_owner (slot int PRIMARY KEY, open boolean NOT NULL)');
  await one.rows('CREATE SEQUENCE order_seq');
}
await a.rows(`INSERT INTO slot_owner VALUES (${SLOT}, true)`);
await b.rows(`INSERT INTO slot_owner VALUES (${SLOT}, false)`);
const book = () => openChapter('data-split/06-rebalance');
const count = async (db) => (await db.one('SELECT count(*)::int AS n FROM orders')).n;

const scenes = {
  // 옛 표를 든 서버가 옮긴 뒤에도 옛 샤드에 저장한다
  stale: async () => {
    const seen = {};
    const save = book().codeOf('칸의 주인만 저장을 받는다');
    const naive = 'INSERT INTO orders (order_no, slot, member_id) VALUES ($1, $2, $3)';
    for (const [name, sql] of [['naive', naive], ['guarded', save]]) {
      for (const one of [a, b]) await one.rows('TRUNCATE orders');
      await a.rows('UPDATE slot_owner SET open = true'); await b.rows('UPDATE slot_owner SET open = false');
      const put = (db, no) => db.client.query(sql, [`${name}-${no}`, SLOT, 1]);
      for (let i = 0; i < 100; i += 1) await put(a, i);
      // 옮긴다: 옛 주인을 닫고, 복사하고, 새 주인을 연다.
      await a.rows('UPDATE slot_owner SET open = false');
      for (const row of await a.rows('SELECT * FROM orders')) await b.rows('INSERT INTO orders VALUES ($1, $2, $3)', [row.order_no, row.slot, row.member_id]);
      await b.rows('UPDATE slot_owner SET open = true');
      let refused = 0;
      for (let i = 100; i < 150; i += 1) {
        const { rowCount } = await put(a, i);
        if (rowCount === 0) { refused += 1; await put(b, i); }
      }
      seen[name] = { refused, inNew: await count(b) };
    }
    return seen;
  },
  // 저장이 끝나기 전에 칸을 닫으려 하면 기다린다
  closing: async () => {
    const writer = await shard('a', 'writer');
    const watch = await shard('a', 'watch');
    await writer.rows('BEGIN');
    await writer.client.query(book().codeOf('칸의 주인만 저장을 받는다'), ['late-1', SLOT, 1]);
    const closing = a.rows('UPDATE slot_owner SET open = false WHERE slot = $1', [SLOT]);
    await waitBlocked(watch, a.pid);
    await writer.rows('COMMIT');
    await closing;
    const copied = await count(a);
    const { rowCount } = await writer.client.query(book().codeOf('칸의 주인만 저장을 받는다'), ['late-2', SLOT, 1]);
    await Promise.all([writer.end(), watch.end()]);
    return { waited: true, copied, after: rowCount };
  },
  // 샤드마다 따로 세는 번호는 칸을 옮긴 뒤 겹친다
  numbers: async () => {
    const make = (db) => db.run(`INSERT INTO orders SELECT '0417-' || nextval('order_seq'), ${SLOT}, 1`);
    for (let i = 0; i < 500; i += 1) await make(a);
    for (let i = 0; i < 300; i += 1) await b.rows(`SELECT nextval('order_seq')`);
    for (const row of await a.rows('SELECT * FROM orders')) await b.rows('INSERT INTO orders VALUES ($1, $2, $3)', [row.order_no, row.slot, row.member_id]);
    let failed = 0;
    for (let i = 0; i < 300; i += 1) if ((await make(b)).code === '23505') failed += 1;
    return { failed };
  },
};
report(await scenes[scene]());
await Promise.all([a.end(), b.end(), main.end()]);
