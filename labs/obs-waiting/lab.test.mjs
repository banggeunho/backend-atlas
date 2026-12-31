// 원고의 코드와 표를 그대로 실행해 견준다. 시간은 컴퓨터마다 달라 어림으로 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { eventLoopUtilization, monitorEventLoopDelay } from 'node:perf_hooks';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('observability/06-waiting');
const near = (value, want, slack = Math.max(want * 0.3, 15)) => assert.ok(Math.abs(value - want) <= slack, `${value}은 ${want}과 다름`);
const numbers = (text) => [...text.matchAll(/([\d.,]+)(ms|초|%|건)/g)].map(([, n, unit]) => Number(n.replace(',', '')) * (unit === '초' ? 1000 : 1));
let lab;
before(async () => {
  lab = await startLab({ name: 'node-pg-tx-obs-wait' });
  lab.sql('CREATE TABLE orders (id int PRIMARY KEY, n int NOT NULL); INSERT INTO orders SELECT i, 0 FROM generate_series(0, 999) i');
});
after(() => lab.stop());

test('표: CPU로는 구분되지 않고, 자리마다의 대기는 막은 곳을 가리킨다', async () => {
  const places = { before: [], loop: ['loop'], file: ['file'], coupon: ['coupon'], held: ['pool'], lock: ['query', 'pool'] };
  const rows = book.experimentRows(0);
  for (const [i, [blocked, grown]] of Object.entries(places).entries()) {
    const seen = await lab.run('obs-waiting/places.mjs', blocked);
    const [, cpu, all, wait] = rows[i];
    near(seen.cpu, numbers(cpu)[0], 8);
    near(seen.all, numbers(all)[0]);
    numbers(wait).forEach((want, at) => near(seen[grown[at]], want));
  }
  const moved = await lab.run('obs-waiting/places.mjs', 'moved');
  near(moved.all, 170, 40);
});

test('표: 연결을 늘려도 처리량은 같고, 기다림이 락으로 옮겨 간다', async () => {
  for (const [connections, perSecond, pool, lock, all] of book.experimentRows(1)) {
    const seen = await lab.run('obs-waiting/servers.mjs', parseInt(connections, 10));
    near(seen.perSecond, numbers(perSecond)[0], 6);
    near(seen.pool, numbers(pool)[0] ?? 0, 130);
    near(seen.lock, numbers(lock)[0], 130);
    near(seen.all, numbers(all)[0], 180);
  }
});

test('연결을 기다린 시간과 쥔 시간을 재고, 실패해도 돌려준다', async () => {
  const [times, seen, released] = [[0, 40, 200, 300, 310, 330], [], []];
  const pool = { connect: async () => ({ release: (broken) => released.push(broken) }) };
  const failures = [];
  const { withConnection } = await book.evaluate('연결을 기다린 시간과 쥔 시간 재기', { clock: { now: () => times.shift() }, pool, count: (name) => failures.push(name), observe: (...one) => seen.push(one) }, ['withConnection']);
  await assert.rejects(withConnection(async () => { throw new Error('조회 실패'); }), /조회 실패/);
  assert.equal(await withConnection(async () => 'ok'), 'ok');
  assert.deepEqual(seen, [['pool_wait_ms', 40], ['pool_held_ms', 160], ['pool_wait_ms', 10], ['pool_held_ms', 20]]);
  assert.deepEqual(released, [true, false]);
  pool.connect = async () => { throw new Error('시간 초과'); };
  await assert.rejects(withConnection(async () => 'ok'), /시간 초과/);
  assert.deepEqual(failures, ['pool_failed']);
});

test('서버의 상태에 루프의 지연과 풀의 수가 남는다', async () => {
  const pool = { totalCount: 5, idleCount: 1, waitingCount: 7 };
  const { snapshot, delay } = await book.evaluate('10초마다 남기는 서버의 상태', { monitorEventLoopDelay, eventLoopUtilization, pool }, ['snapshot', 'delay']);
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  for (const until = performance.now() + 200; performance.now() < until;);
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  const seen = snapshot();
  delay.disable();
  assert.ok(seen.loopP99 > 150 && seen.loopP99 < 400, String(seen.loopP99));
  assert.ok(seen.loopMax >= seen.loopP99 * 0.99, String(seen.loopMax));
  assert.ok(seen.utilization > 0.4 && seen.utilization <= 1, String(seen.utilization));
  assert.deepEqual([seen.poolInUse, seen.poolWaiting], [4, 7]);
});

test('DB 안에서 기다리는 연결과 트랜잭션을 열어 둔 연결이 보인다', async () => {
  const { seen, blocked, pids } = await lab.run('obs-waiting/inside.mjs');
  assert.deepEqual(seen.map(({ state, wait_event_type: type, count }) => [state, type, Number(count)]),
    [['active', 'Lock', 2], ['active', null, 1], ['idle in transaction', 'Client', 1]]);
  // 기다리는 둘 가운데 누가 먼저 줄을 섰는지는 돌릴 때마다 다르다.
  const [owner, ...waiters] = pids;
  assert.deepEqual(blocked.map(({ waiting }) => waiting).sort(), waiters.sort());
  assert.ok(blocked.some(({ blocked_by: by }) => by.includes(owner)));
});
