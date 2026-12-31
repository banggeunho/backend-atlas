// 한 행에 몰린 주문의 장면. 상대가 기다리는 것을 확인한 뒤 다음 문장을 보낸다.
import { report, session, waitBlocked, waitUntil } from '../tx-common/session.mjs';
import { commitIf, placeOrder, statements, stepQuery, TAKE_SHARD, takeShard } from './book.mjs';

const watch = await session('감시');
const open = (count) => Promise.all(Array.from({ length: count }, (_, i) => session(`주문 ${i + 1}`)));
const take = (product) => statements('재고를 줄이는 문장')[0].replace('product_id = 7', `product_id = ${product}`);
const fromShard = (shard, { product = 7, need = 1 } = {}) => TAKE_SHARD.replace('$1', product).replace('$2', shard)
  .replace('quantity - 1', `quantity - ${need}`).replace('quantity >= 1', `quantity >= ${need}`);
// 원고가 권하지 않는 방법. 남은 조각을 하위 쿼리로 찾아 잠근다.
const SEARCH = `UPDATE stock_shard SET quantity = quantity - 1
  WHERE product_id = 7 AND shard = (SELECT shard FROM stock_shard WHERE product_id = 7 AND quantity >= 1
    ORDER BY shard LIMIT 1 FOR NO KEY UPDATE)`;

// 0줄이면 다음 번호의 조각으로 넘어가 한 바퀴 돈다. release면 넘어가기 전에 저장점으로 되돌려 락을 푼다.
const walk = async (s, shards, chosen, { release = false, ...item } = {}) => {
  if (release) await s.rows('SAVEPOINT shard');
  for (let i = 0; i < shards; i += 1) {
    if (release && i > 0) await s.rows('ROLLBACK TO SAVEPOINT shard');
    const result = await s.run(fromShard((chosen + i) % shards, item));
    if (!result.ok || result.count) return { ...result, sent: i + 1 };
  }
  return { ok: true, count: 0, sent: shards };
};
const search = async (s, shards, chosen) => {
  const first = await s.run(fromShard(chosen));
  return !first.ok || first.count ? first : s.run(SEARCH);
};
// 번호를 섞어 조각을 고른다.
const pick = (id) => (Math.imul(id, 2654435761) >>> 8) % 10;
const finish = (s, { ok, count }) => s.rows(ok && count ? 'COMMIT' : 'ROLLBACK');

const setShards = async (count, each) => {
  await watch.rows('DELETE FROM stock_shard');
  await watch.rows('INSERT INTO stock_shard SELECT 7, n, $2::int FROM generate_series(0, $1::int - 1) n', [count, each]);
};
const left = async () => (await watch.one('SELECT sum(quantity)::int AS n FROM stock_shard')).n;

// 모두 고치기만 하고 커밋하지 않는다. 락을 얻은 연결과 기다리는 연결을 센다.
const hold = async (shards) => {
  const sessions = await open(20);
  await setShards(shards, 100);
  let done = 0;
  const running = Promise.allSettled(sessions.map(async (s, i) => {
    await s.rows('BEGIN');
    await s.rows(fromShard(i % shards));
    done += 1;
  }));
  const pids = sessions.map((s) => s.pid);
  const counted = await waitUntil(async () => {
    const rows = await watch.rows(`SELECT wait_event, count(*)::int AS n FROM pg_stat_activity
      WHERE pid = ANY ($1) AND wait_event_type = 'Lock' GROUP BY 1`, [pids]);
    const waiting = rows.reduce((sum, row) => sum + row.n, 0);
    return done + waiting === 20 ? { holding: done, waiting, events: Object.fromEntries(rows.map((row) => [row.wait_event, row.n])) } : null;
  }, '스무 연결의 상태');
  await watch.rows('SELECT pg_terminate_backend(pid) FROM unnest($1::int[]) pid', [pids]);
  await running;
  return counted;
};

// 요청 100개를 연결 20개로 끝까지 보낸다. 커밋을 보내기 전까지를 고치는 중으로 센다.
const finishAll = async (shards) => {
  const sessions = await open(20);
  await setShards(shards, 100 / shards);
  let [holding, most, next, sold] = [0, 0, 0, 0];
  const work = async (s) => {
    while (next < 100) {
      const shard = next % shards;
      next += 1;
      await s.rows('BEGIN');
      const { count } = await s.run(fromShard(shard));
      sold += count;
      holding += 1;
      most = Math.max(most, holding);
      await s.rows('SELECT 1');
      holding -= 1;
      await s.rows('COMMIT');
    }
  };
  await Promise.all(sessions.map(work));
  return { most, sold, left: await left() };
};

// 주문 번호를 섞어 조각을 고른다. 무작위 대신 식을 써서 늘 같은 결과가 나온다.
const sell = async (fallback) => {
  await setShards(10, 10);
  let sold = 0;
  for (let order = 1; order <= 100; order += 1) {
    const { shard } = await watch.one('SELECT (hashint8extended($1, 0) & 9223372036854775807) % 10 AS shard', [order]);
    sold += (await (fallback ? walk(watch, 10, Number(shard)) : watch.run(fromShard(shard)))).count;
  }
  return { sold, left: await left(), more: (await walk(watch, 10, 3)).count };
};

const lastOne = async (find, waits) => {
  const [a, b] = await open(2);
  await setShards(1, 1);
  await a.rows('BEGIN');
  await a.rows(fromShard(0));
  const answer = find(b);
  await (waits ? waitBlocked(watch, b.pid) : answer);
  await a.rows('ROLLBACK');
  return { got: (await answer).count, left: await left() };
};

// 연결 20개로 상품마다 100개인 재고에 주문 200건을 겹친다. 열에 하나는 롤백한다.
const crowdRound = async (sessions, products, round) => {
  await watch.rows('DELETE FROM stock_shard');
  await watch.rows('INSERT INTO stock_shard SELECT p, n, 10 FROM unnest($1::int[]) p, generate_series(0, 9) n', [products]);
  const seen = { sold: 0, codes: [], mostSent: 0 };
  const buy = async (s, id) => {
    for (const product of products) {
      const result = await walk(s, 10, pick(id + round * 200), { product });
      seen.mostSent = Math.max(seen.mostSent, result.sent);
      if (!result.ok) seen.codes.push(result.code);
      if (!result.count) return false;
    }
    return id % 10 !== 0;
  };
  let next = 0;
  const work = async (s) => {
    while (next < 200) {
      const id = next += 1;
      await s.rows('BEGIN');
      const keep = await buy(s, id);
      await s.rows(keep ? 'COMMIT' : 'ROLLBACK');
      seen.sold += Number(keep);
    }
  };
  await Promise.all(sessions.map(work));
  return { ...seen, left: await left() };
};
const crowd = async (products) => {
  const sessions = await open(20);
  const rounds = [];
  for (let round = 0; round < 5; round += 1) rounds.push(await crowdRound(sessions, products, round));
  return rounds;
};

// 원고의 takeShard를 원고의 커밋 함수 안에서 그대로 돌린다. 0줄이면 다음 번호로 넘어가고, 한 바퀴를 돌면 false다.
const bookShard = async () => {
  const sessions = await open(20);
  await setShards(10, 10);
  let next = 0;
  let sold = 0;
  const work = async ({ client }) => {
    while (next < 200) {
      const id = next += 1;
      const ok = await commitIf(client, () => takeShard(() => pick(id))(client, 7));
      sold += Number(ok);
    }
  };
  await Promise.all(sessions.map(work));
  const tried = [];
  const spy = { query: (sql, params) => { tried.push(params[1]); return watch.client.query(sql, params); } };
  const more = await takeShard(() => 3)(spy, 7);
  return { sold, left: await left(), more, tried };
};

// 기다린 뒤 0줄로 끝난 문장은 락을 쥐고, 처음부터 빈 조각을 본 문장은 쥐지 않는다.
const zeroRows = async () => {
  const [a, b, c] = await open(3);
  const probe = async () => (await c.run('SELECT 1 FROM stock_shard WHERE shard = 0 FOR NO KEY UPDATE NOWAIT')).code ?? '비어 있음';
  await setShards(1, 1);
  await a.rows('BEGIN');
  await b.rows('BEGIN');
  await a.rows(fromShard(0));
  const waiting = b.run(fromShard(0));
  await waitBlocked(watch, b.pid);
  await a.rows('COMMIT');
  const waited = [(await waiting).count, await probe()];
  await b.rows('ROLLBACK');
  await b.rows('BEGIN');
  return { waited, fresh: [(await b.run(fromShard(0))).count, await probe()] };
};

// 조각 1과 3의 마지막 1개가 팔리는 중에, 조각 3을 고른 주문과 조각 0을 고른 주문이 온다.
const drain = async (find) => {
  const [last1, last3, from3, from0] = await open(4);
  await setShards(4, 0);
  await watch.rows('UPDATE stock_shard SET quantity = 1 WHERE shard IN (1, 3)');
  for (const s of [last1, last3, from3, from0]) await s.rows('BEGIN');
  await last1.rows(fromShard(1));
  await last3.rows(fromShard(3));
  const buy = async (s, chosen) => {
    const result = await find(s, 4, chosen);
    await finish(s, result);
    return result.code ?? result.count;
  };
  const first = buy(from3, 3);
  await waitBlocked(watch, from3.pid);
  const second = buy(from0, 0);
  await waitBlocked(watch, from3.pid, from0.pid);
  await last3.rows('COMMIT');
  await waitUntil(async () => (await watch.one('SELECT pg_blocking_pids($1) && $2::int[] AS yes', [from3.pid, [last1.pid, from0.pid]])).yes, '조각 1을 기다림');
  await last1.rows('COMMIT');
  return Promise.all([first, second]);
};

// 조각 4와 8이 팔리는 중에 A는 4번부터, B는 8번부터 돈다. 둘 다 기다린 뒤 0줄로 끝나 그 조각의 락을 쥔다.
// before는 A와 B가 오기 전의 재고, sold는 팔리는 중인 수량, need는 A와 B가 사는 수량이다.
const opposite = async ({ before, sold, need, order, release }) => {
  const [last4, last8, a, b] = await open(4);
  const LAST = { 4: last4, 8: last8 };
  await setShards(10, 0);
  for (const shard of [4, 8]) await watch.rows('UPDATE stock_shard SET quantity = $2 WHERE shard = $1', [shard, before[shard]]);
  for (const s of [last4, last8, a, b]) await s.rows('BEGIN');
  for (const shard of [4, 8]) await LAST[shard].rows(fromShard(shard, { need: sold[shard] }));
  const buy = async (s, chosen, count) => {
    const result = await walk(s, 10, chosen, { need: count, release });
    await finish(s, result);
    return result.code ?? result.count;
  };
  const first = buy(a, 4, need.a);
  await waitBlocked(watch, a.pid);
  const second = buy(b, 8, need.b);
  await waitBlocked(watch, a.pid, b.pid);
  if (order === 'together') await Promise.all([last4.rows('COMMIT'), last8.rows('COMMIT')]);
  // 먼저 풀린 쪽이 한 바퀴를 돌아 상대가 고른 조각 앞에 설 때까지 기다린다.
  const [early, moving, target] = order === '4 먼저' ? [last4, a, [last8, b]] : [last8, b, [last4, a]];
  if (order !== 'together') {
    await early.rows('COMMIT');
    await waitUntil(async () => (await watch.one('SELECT pg_blocking_pids($1) && $2::int[] AS yes', [moving.pid, target.map((s) => s.pid)])).yes, '상대가 고른 조각 앞에 섬');
    await target[0].rows('COMMIT');
  }
  const codes = await Promise.all([first, second]);
  for (const s of [last4, last8, a, b]) await s.end();
  return codes;
};
// 모두 1개씩 산다.
const SAME = { before: { 4: 1, 8: 1 }, sold: { 4: 1, 8: 1 }, need: { a: 1, b: 1 } };
const sameNeed = async () => {
  const seen = [await opposite({ ...SAME, order: '4 먼저' }), await opposite({ ...SAME, order: '8 먼저' })];
  for (let i = 0; i < 20; i += 1) seen.push(await opposite({ ...SAME, order: 'together' }));
  return [...new Set(seen.map(String))];
};
// B는 2개를 사려 한다. 조각 8에는 1개가 남으므로 B는 0줄이지만 A에게는 살 수 있는 조각이다.
const mixedNeed = (release) => opposite({ before: { 4: 2, 8: 3 }, sold: { 4: 2, 8: 2 }, need: { a: 1, b: 2 }, order: '8 먼저', release });
// 앞 상품에서 줄인 재고는 저장점으로 되돌려도 남는다.
const keepsFirst = async () => {
  const [a] = await open(1);
  await watch.rows('DELETE FROM stock_shard');
  await watch.rows('INSERT INTO stock_shard VALUES (7, 0, 5), (8, 0, 0), (8, 1, 5)');
  await a.rows('BEGIN');
  await walk(a, 1, 0, { product: 7, release: true });
  await walk(a, 2, 0, { product: 8, release: true });
  await a.rows('COMMIT');
  return (await watch.rows('SELECT quantity FROM stock_shard ORDER BY product_id, shard')).map((row) => row.quantity);
};

// 상품 7과 8을 하나씩 쥔 뒤 상대의 상품으로 간다.
const crossed = async () => {
  const [a, b] = await open(2);
  await watch.rows('DELETE FROM stock_shard');
  await watch.rows('INSERT INTO stock_shard VALUES (7, 0, 5), (8, 0, 5)');
  await a.rows('BEGIN');
  await b.rows('BEGIN');
  await walk(a, 1, 0);
  await walk(b, 1, 0, { product: 8 });
  const buy = async (s, product) => {
    const result = await walk(s, 1, 0, { product });
    await finish(s, result);
    return result.code ?? result.count;
  };
  const waiting = buy(a, 8);
  await waitBlocked(watch, a.pid);
  return (await Promise.all([waiting, buy(b, 7)])).toSorted();
};

const reaction = async (order, product) => {
  await order.rows('BEGIN');
  let result = null;
  const running = order.run(take(product)).then((answer) => { result = answer; });
  const seen = await waitUntil(async () => {
    if (result) return '지나감';
    const { waiting } = await watch.one(`SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = $1`, [order.pid]);
    return waiting ? '기다림' : null;
  }, `상품 ${product}의 주문`);
  // 오류나 0줄로 끝난 것은 지나간 것이 아니다.
  if (seen === '지나감' && !(result.ok && result.count === 1)) throw new Error(`상품 ${product}의 주문이 실패함: ${JSON.stringify(result)}`);
  return { result: seen, running };
};
// 배치가 상품 2000까지 고친 때에 주문을 보낸다.
const [BEGIN, LOCK, CHANGE, COMMIT] = statements('묶음마다 커밋하기');
const nextChunk = (sql) => sql.replace('BETWEEN 1 AND 1000', 'BETWEEN 1001 AND 2000');
const batch = async (chunked) => {
  const [job, ...orders] = await open(4);
  const once = [BEGIN, CHANGE, nextChunk(CHANGE)];
  const split = [BEGIN, LOCK, CHANGE, COMMIT, BEGIN, nextChunk(LOCK), nextChunk(CHANGE)];
  for (const sql of chunked ? split : once) await job.rows(sql);
  const results = [];
  for (const [i, product] of [1, 1500, 5000].entries()) results.push(await reaction(orders[i], product));
  await job.rows('ROLLBACK');
  await Promise.all(results.map((r) => r.running));
  for (const order of orders) await order.rows('ROLLBACK');
  return results.map((r) => r.result);
};
// 앞서 팔려 자리가 뒤로 간 상품 5를 주문이 먼저 쥔다. 배치가 온 뒤 주문은 상품 40으로 간다.
const batchMeetsOrder = async (lockFirst) => {
  const [order, job] = await open(2);
  await watch.rows(take(5));
  await order.rows(BEGIN);
  await job.rows(BEGIN);
  await order.rows(take(5));
  const running = job.run(lockFirst ? LOCK : CHANGE);
  await waitBlocked(watch, job.pid);
  const bought = await order.run(take(40));
  await finish(order, bought);
  let changed = await running;
  if (lockFirst && changed.ok) changed = await job.run(CHANGE);
  await finish(job, changed);
  return [bought, changed].map((result) => result.code ?? result.count);
};
// 문장 하나가 도중에 멈춰도, 앞에서 고친 상품의 락은 이미 쥐고 있다. 테이블을 저장된 순서로 훑으므로 처음과 마지막 행을 쓴다.
const midway = async () => {
  const [blocker, job, order] = await open(3);
  const edge = async (direction) => (await watch.one(`SELECT product_id AS id FROM stock ORDER BY ctid ${direction} LIMIT 1`)).id;
  const [first, last] = [await edge('ASC'), await edge('DESC')];
  await blocker.rows('BEGIN');
  await blocker.rows(take(last));
  const whole = job.run('UPDATE stock SET safety = 20 WHERE product_id <= 10000');
  await waitBlocked(watch, job.pid);
  const { result, running } = await reaction(order, first);
  const { blockers } = await watch.one('SELECT pg_blocking_pids($1) AS blockers', [order.pid]);
  await blocker.rows('ROLLBACK');
  await whole;
  await running;
  await order.rows('ROLLBACK');
  return { result, byBatch: blockers.includes(job.pid) };
};

const SAVE_ORDER = `INSERT INTO orders (id, customer_id, created_at, updated_at, seller_id, total_amount, status, order_no)
  VALUES ($1, 42, now(), now(), 1, 30000, 'pending', 'ORD-' || $1)`;
const countOrders = async () => (await watch.one('SELECT count(*)::int AS n FROM orders')).n;
const late = async () => {
  const [a, b] = await open(2);
  await watch.rows('DELETE FROM orders');
  const saveOrder = (client, { id }) => client.query(SAVE_ORDER.replaceAll('$1', String(id)));
  // 쿠폰을 저장하는 동안 다른 주문이 같은 상품을 산다.
  let other = null;
  const meet = async () => { other = await reaction(b, 7); await b.rows('COMMIT'); };
  const buy = (id, saveCoupon) => placeOrder({ saveOrder, saveCoupon })(a.client, { id, productId: 7 });
  const sold = [await buy(1, meet), await countOrders()];
  await watch.rows('UPDATE stock SET quantity = 0 WHERE product_id = 7');
  const soldOut = [await buy(2, async () => {}), await countOrders()];
  await watch.rows('UPDATE stock SET quantity = 500 WHERE product_id = 7');
  // 재고부터 줄이면 뒤의 주문은 앞의 커밋을 기다린다.
  await a.rows('BEGIN');
  await a.rows(take(7));
  const early = await reaction(b, 7);
  await a.rows('ROLLBACK');
  await early.running;
  await b.rows('ROLLBACK');
  return { whileSaving: other.result, sold, soldOut, stockFirst: early.result };
};

const append = async () => {
  const sessions = await open(5);
  const merge = statements('쌓인 조회를 합치기')[0];
  const add = (s) => s.rows('INSERT INTO product_view_event VALUES (7)');
  await watch.rows('TRUNCATE product_view, product_view_event');
  for (const s of sessions) { await s.rows('BEGIN'); await add(s); }
  const { n: waiting } = await watch.one(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'`);
  for (const s of sessions.slice(1)) await s.rows('COMMIT');
  const views = async () => Number((await watch.one('SELECT views FROM product_view WHERE product_id = 7')).views);
  await watch.rows(merge);
  const first = await views();
  await sessions[0].rows('COMMIT');
  await watch.rows(merge);
  return { waiting, first, second: await views(), rest: (await watch.rows('SELECT * FROM product_view_event')).length };
};
// 한도가 있는 수를 쌓으면, 둘 다 남은 1개를 보고 저마다 넣는다.
const oversell = async () => {
  const [a, b] = await open(2);
  await watch.rows('DROP TABLE IF EXISTS stock_move');
  await watch.rows('CREATE TABLE stock_move (change integer NOT NULL)');
  await watch.rows('INSERT INTO stock_move VALUES (1)');
  const put = 'INSERT INTO stock_move SELECT -1 WHERE (SELECT sum(change) FROM stock_move) >= 1';
  await a.rows('BEGIN');
  await b.rows('BEGIN');
  const counts = [(await a.run(put)).count, (await b.run(put)).count];
  await a.rows('COMMIT');
  await b.rows('COMMIT');
  return { counts, left: (await watch.one('SELECT sum(change)::int AS n FROM stock_move')).n };
};

// 상품 7에 몰린 줄과 함께, 무관한 락 대기를 둘 띄운다. 하나는 상품 8의 배치, 하나는 다른 데이터베이스의 stock이다.
const unrelated = async () => {
  await watch.rows('CREATE DATABASE other');
  const others = await Promise.all(Array.from({ length: 4 }, (_, i) => session(`다른 DB ${i}`, { database: 'other' })));
  await others[0].rows('CREATE TABLE stock AS SELECT 1 AS product_id, 9 AS quantity');
  const change = 'UPDATE stock SET quantity = quantity - 1';
  await others[0].rows('BEGIN');
  await others[0].rows(change);
  const waiting = [];
  for (const s of others.slice(1)) { waiting.push(s.run(change)); await waitBlocked(watch, s.pid); }
  const [batchJob, order] = await open(2);
  await batchJob.rows('BEGIN');
  await batchJob.rows(take(8));
  waiting.push(order.run(take(8)));
  await waitBlocked(watch, order.pid);
  return async () => { await others[0].rows('ROLLBACK'); await batchJob.rows('ROLLBACK'); await Promise.all(waiting); };
};
const diagnose = async () => {
  const [where, which] = statements('몰린 행과 상품 찾기');
  const [head] = statements('대기 줄의 맨 앞 연결 찾기');
  const release = await unrelated();
  const sessions = await open(5);
  await sessions[0].rows('BEGIN');
  await sessions[0].rows(take(7));
  const normal = (await watch.rows(where)).length;
  const running = [];
  for (const s of sessions.slice(1)) { running.push(s.run(take(7))); await waitBlocked(watch, s.pid); }
  const pids = sessions.map((s) => s.pid);
  const waits = Object.fromEntries((await watch.rows(`SELECT wait_event, count(*)::int AS n FROM pg_stat_activity WHERE pid = ANY ($1) AND wait_event_type = 'Lock' GROUP BY 1`, [pids])).map((row) => [row.wait_event, row.n]));
  const step = (await watch.rows(stepQuery(0))).filter((row) => row.wait_event_type === 'Lock').map((row) => row.wait_event).toSorted();
  const places = await watch.rows(where);
  const [{ page, tuple }] = places;
  const product = await watch.rows(which.replace('(0,7)', `(${page},${tuple})`));
  const heads = await watch.rows(head.replace('page = 0 AND tuple = 7', `page = ${page} AND tuple = ${tuple}`));
  const allHeads = await watch.rows('SELECT DISTINCT b AS pid FROM pg_stat_activity, unnest(pg_blocking_pids(pid)) b WHERE cardinality(pg_blocking_pids(b)) = 0');
  await sessions[0].rows('ROLLBACK');
  await Promise.all(running);
  await release();
  return { normal, waits, step, places: places.map((p) => Number(p.waiting)), product: product.map((p) => Number(p.product_id)),
    heads: heads.map((h) => [h.pid === sessions[0].pid, h.state]), allHeads: allHeads.length };
};

const SCENES = {
  holdOne: () => hold(1), holdTen: () => hold(10), finishOne: () => finishAll(1), finishTen: () => finishAll(10),
  sellPicked: () => sell(false), sellAll: () => sell(true),
  lastWait: () => lastOne((s) => walk(s, 1, 0), true),
  lastSkip: () => lastOne((s) => s.run(SEARCH.replace('FOR NO KEY UPDATE', 'FOR NO KEY UPDATE SKIP LOCKED')), false),
  bookShard, crowdOne: () => crowd([7]), crowdTwo: () => crowd([7, 8]), zeroRows, drainWalk: () => drain(walk), drainSearch: () => drain(search), crossed,
  sameNeed, mixedNeed: () => mixedNeed(false), mixedReleased: () => mixedNeed(true), keepsFirst,
  batchPlain: () => batchMeetsOrder(false), batchLocked: () => batchMeetsOrder(true),
  batchOnce: () => batch(false), batchSplit: () => batch(true), midway, late, append, oversell, diagnose,
};
report(await SCENES[process.argv[2]]());
process.exit(0);
