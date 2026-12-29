// 프라이머리 DB와 레플리카를 끊고 승격해 원고의 표를 견준다. 투표를 흉내 내지는 않는다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { servers } from '../dtx-common/servers.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/13-consensus');
let lab;
let s;
before(async () => {
  lab = await startLab({ name: 'node-pg-tx-dtx-consensus', dbMemory: 384, appMemory: 128, settings: { shared_buffers: '16MB' } });
  s = servers(lab);
});
after(() => lab?.stop());

const until = async (check, what) => {
  for (let i = 0; i < 100; i += 1) { if (check()) return; await sleep(100); }
  throw new Error(`기다렸지만 되지 않음: ${what}`);
};
let port = 5440;
// 서버 한 쌍을 만들고, 끊은 다음 레플리카를 승격한다. prepare는 끊기 전, block은 승격 전에 옛 서버에 하는 일이다.
const split = async (name, { prepare = () => {}, block = () => {} } = {}) => {
  const [old, next] = [{ name: `${name}_old`, port: port += 1 }, { name: `${name}_new`, port: port += 1 }];
  s.primary(old.name, old.port);
  s.sql(old.port, 'CREATE TABLE orders (id int PRIMARY KEY)');
  s.replica(next.name, next.port, old.port);
  await until(() => s.sql(old.port, 'SELECT count(*) FROM pg_stat_replication') === '1', '복제 시작');
  await prepare(old, next);
  s.sql(old.port, 'INSERT INTO orders VALUES (0)');
  await until(() => s.sql(next.port, 'SELECT count(*) FROM orders') === '1', '복제');
  s.sql(next.port, `ALTER SYSTEM SET primary_conninfo = ''`);
  s.sql(next.port, 'SELECT pg_reload_conf()');
  await until(() => s.sql(next.port, 'SELECT count(*) FROM pg_stat_wal_receiver') === '0', '끊김');
  await block(old);
  s.sql(next.port, 'SELECT pg_promote()');
  return { old, next };
};
const order = (at, first) => [0, 1, 2].map((i) => s.ask(at.port, `INSERT INTO orders VALUES (${first + i})`));
const words = (answers) => {
  assert.equal(new Set(answers).size, 1);
  return { ok: '3건 성공', silent: '시간 초과', refused: '오류' }[answers[0]];
};
const sync = async (old, next) => {
  s.sql(old.port, `ALTER SYSTEM SET synchronous_standby_names = 'ANY 1 (${next.name})'`);
  s.sql(old.port, 'SELECT pg_reload_conf()');
  await until(() => s.sql(old.port, 'SELECT sync_state FROM pg_stat_replication') === 'quorum', '동기 복제');
};
const count = (at, where) => Number(s.sql(at.port, `SELECT count(*) FROM orders WHERE ${where}`));

test('표: 옛 서버를 막지 않으면 양쪽이 모두 성공이라고 답한다', async () => {
  const rows = [];
  const plans = { plain: {}, sync: { prepare: sync }, stopped: { block: (old) => s.stop(old.name) } };
  for (const [name, plan] of Object.entries(plans)) {
    const { old, next } = await split(name, plan);
    rows.push([words(order(old, 10)), words(order(next, 20))]);
    if (name === 'plain') assert.deepEqual([count(old, 'id >= 20'), count(next, 'id BETWEEN 10 AND 19')], [0, 0]);
    if (name !== 'stopped') s.bash(`pg_ctl -D /var/lib/postgresql/${old.name} -m immediate -w stop > /dev/null`);
    s.stop(next.name);
  }
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('동기 복제를 기다리던 커밋을 취소하면 옛 서버에는 남는다', async () => {
  const { old, next } = await split('cancel', { prepare: sync });
  // statement_timeout은 커밋을 기다리는 동안에는 걸리지 않아서 다른 연결에서 취소한다.
  const connect = `psql -XqAt -h 127.0.0.1 -p ${old.port} -U postgres -d postgres`;
  const out = s.bash(`${connect} -c "INSERT INTO orders VALUES (10)" > /tmp/cancel.log 2>&1 &
    sleep 1
    ${connect} -c "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE wait_event = 'SyncRep'"
    wait
    cat /tmp/cancel.log`);
  assert.match(out, /committed locally/);
  assert.deepEqual([count(old, 'id = 10'), count(next, 'id = 10')], [1, 0]);
});
