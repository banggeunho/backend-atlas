// 한 PostgreSQL 안의 데이터베이스 둘을 옛 DB와 새 DB로 삼는다. 컨테이너 안에서 쓴다. wal_level=logical이어야 한다.
import { session, waitUntil } from '../tx-common/session.mjs';

export const makePair = async () => {
  const main = await session('main');
  for (const name of ['old_db', 'new_db']) await main.rows(`CREATE DATABASE ${name}`);
  const open = (name, who = 'app') => session(who, { database: name });
  const [old, fresh] = [await open('old_db'), await open('new_db')];
  // 같은 서버 안에서는 슬롯을 먼저 따로 만들어야 구독이 멈추지 않는다.
  const follow = async (from, to, { name, publication, copy = true, options = '' }) => {
    await from.rows(`SELECT pg_create_logical_replication_slot($1, 'pgoutput')`, [name]);
    const [{ db }] = await from.rows('SELECT current_database() AS db');
    await to.rows(`CREATE SUBSCRIPTION ${name} CONNECTION 'host=127.0.0.1 user=postgres dbname=${db}' PUBLICATION ${publication} WITH (create_slot = false, copy_data = ${copy}${options})`);
  };
  const lag = async (from, name) => Number((await from.one('SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn) AS n FROM pg_replication_slots WHERE slot_name = $1', [name])).n);
  const copied = (to) => waitUntil(async () => (await to.one(`SELECT bool_and(srsubstate = 'r') AS yes FROM pg_subscription_rel r JOIN pg_class c ON c.oid = r.srrelid WHERE c.relkind = 'r'`)).yes, '처음 복사');
  // 지금까지의 변경이 모두 건너갔을 때 돌아온다.
  const caughtUp = async (from, name) => {
    const { at } = await from.one('SELECT pg_current_wal_lsn() AS at');
    await waitUntil(async () => (await from.one('SELECT confirmed_flush_lsn >= $2::pg_lsn AS yes FROM pg_replication_slots WHERE slot_name = $1', [name, at])).yes, '따라잡기');
  };
  return { main, old, fresh, open, follow, lag, copied, caughtUp };
};
