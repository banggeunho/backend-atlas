// 옛 DB 하나와 샤드 여덟을 한 PostgreSQL 안에 만들고, 샤드 하나를 넘기거나 되돌리는 동작을 준다.
import { hash } from '../split-common/hash.mjs';
import { session, waitUntil } from '../tx-common/session.mjs';

export const [SHARDS, SLOTS] = [8, 1024];
const EACH = SLOTS / SHARDS;
export const slotOf = (member) => hash(member) % SLOTS;
export const shardOf = (slot) => Math.floor(slot / EACH) + 1;
const span = (shard) => [(shard - 1) * EACH, shard * EACH - 1];

const makeTables = async (db, open) => {
  await db.rows('CREATE TABLE orders (slot int, id bigint, amount int NOT NULL, PRIMARY KEY (slot, id))');
  await db.rows('CREATE TABLE slot_owner (slot int PRIMARY KEY, open boolean NOT NULL)');
  await db.rows('CREATE SEQUENCE order_no');
  await db.rows('INSERT INTO slot_owner SELECT n, $1 FROM generate_series(0, 1023) n', [open]);
};
const follow = async (from, to, name, options) => {
  const { db } = await from.one('SELECT current_database() AS db');
  await from.rows(`SELECT pg_create_logical_replication_slot($1, 'pgoutput')`, [name]);
  await to.rows(`CREATE SUBSCRIPTION ${name} CONNECTION 'host=127.0.0.1 user=postgres dbname=${db}' PUBLICATION ${name} WITH (create_slot = false, ${options})`);
};
const drained = async (from, name) => {
  const { at } = await from.one('SELECT pg_current_wal_lsn() AS at');
  await waitUntil(async () => (await from.one('SELECT confirmed_flush_lsn >= $2::pg_lsn AS yes FROM pg_replication_slots WHERE slot_name = $1', [name, at])).yes, '따라잡기');
};
const FINGERPRINT = `SELECT count(*)::int AS n, md5(string_agg(concat_ws('|', slot, id, amount), ',' ORDER BY slot, id)) AS print FROM orders WHERE slot BETWEEN $1 AND $2`;

export const makeCluster = async ({ closeSql, openSql }) => {
  const main = await session('main');
  const names = ['old_db', ...Array.from({ length: SHARDS }, (_, i) => `shard_${i + 1}`)];
  for (const name of names) await main.rows(`CREATE DATABASE ${name}`);
  // dbs[0]이 옛 DB, dbs[n]이 샤드 n이다.
  const dbs = await Promise.all(names.map((database) => session('mover', { database })));
  const [old] = dbs;
  for (const db of dbs) await makeTables(db, db === old);
  // 번호가 겹치지 않도록 받는 쪽의 시퀀스를 넉넉히 앞으로 옮긴다.
  const pushNumbers = async (from, to) => {
    const { n } = await from.one('SELECT last_value AS n FROM order_no');
    await to.rows(`SELECT setval('order_no', greatest(last_value, $1)) FROM order_no`, [Number(n) + 100_000]);
  };
  const same = async (shard) => {
    const [a, b] = await Promise.all([old, dbs[shard]].map((db) => db.one(FINGERPRINT, span(shard))));
    return a.n === b.n && a.print === b.print;
  };
  const act = {
    copy: async (shard) => {
      const [low, high] = span(shard);
      await old.rows(`CREATE PUBLICATION go_${shard} FOR TABLE orders WHERE (slot BETWEEN ${low} AND ${high})`);
      await follow(old, dbs[shard], `go_${shard}`, 'copy_data = true');
      await waitUntil(async () => (await dbs[shard].one(`SELECT bool_and(srsubstate = 'r') AS yes FROM pg_subscription_rel`)).yes, '복사');
      await drained(old, `go_${shard}`);
    },
    close: (shard) => old.rows(closeSql, span(shard)),
    drain: (shard) => drained(old, `go_${shard}`),
    reverse: async (shard) => {
      await dbs[shard].rows(`DROP SUBSCRIPTION go_${shard}`);
      await dbs[shard].rows(`CREATE PUBLICATION back_${shard} FOR TABLE orders`);
      await follow(dbs[shard], old, `back_${shard}`, 'copy_data = false, origin = none');
    },
    open: async (shard) => {
      await pushNumbers(old, dbs[shard]);
      await dbs[shard].rows(openSql, span(shard));
    },
    watch: async () => {},
  };
  // 저장을 닫고, 거꾸로 흘린 것이 모두 닿은 뒤에 옛 DB를 다시 연다.
  const goBack = async (shard) => {
    await dbs[shard].rows(closeSql, span(shard));
    await drained(dbs[shard], `back_${shard}`);
    await old.rows(`DROP SUBSCRIPTION back_${shard}`);
    await pushNumbers(dbs[shard], old);
    await old.rows(openSql, span(shard));
  };
  // 샤드를 열기 전이면 옛 DB가 원본이다. 이어 둔 복제를 끊고 옛 DB만 다시 연다.
  const giveUp = async (shard) => {
    await dbs[shard].rows(closeSql, span(shard));
    await dbs[shard].rows(`DROP SUBSCRIPTION IF EXISTS go_${shard}`);
    await old.rows(`DROP SUBSCRIPTION IF EXISTS back_${shard}`);
    await old.rows(openSql, span(shard));
  };
  return { dbs, act, goBack, giveUp, same, span };
};
