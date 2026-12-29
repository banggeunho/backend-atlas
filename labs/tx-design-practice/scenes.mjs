// 장면 하나를 실행하고 결과를 JSON 한 줄로 적는다. 사용: node scenes.mjs <장면> [값…]
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { outcome, report, session, sleep, waitBlocked, waitUntil } from '../tx-common/session.mjs';
import { codeOf, commitIf, evaluate, statements } from './book.mjs';
import { openPool, openShop, releaseSql, reserveSql, startSql } from './shop.mjs';

const watch = await session('watch');
const provider = await session('결제사', { database: 'provider' });
const TOTAL = 100;
const reset = async (quantity = TOTAL) => {
  await watch.rows('TRUNCATE orders, order_item, order_request, payment, purchase_total, job, stock');
  await provider.rows('TRUNCATE charge');
  await watch.rows('INSERT INTO stock (product_id, updated_at, warehouse_id, quantity) VALUES (7, now(), 1, $1)', [quantity]);
};
const late = (id) => watch.rows(`UPDATE payment SET expires_at = now() - interval '1 s' WHERE order_id = $1`, [id]);
const chargesOf = async (from, to) => (await provider.one('SELECT count(*)::int AS n FROM charge WHERE order_id BETWEEN $1 AND $2', [from, to])).n;
const ordersOf = async (from, to) => (await watch.one(
  `SELECT count(*)::int AS n FROM orders WHERE id BETWEEN $1 AND $2 AND status <> 'cancelled'`, [from, to])).n;
const repeat = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const held = () => { let open; const gate = new Promise((resolve) => { open = resolve; }); return { gate, open }; };

// 네 가지 대조. 앞의 셋은 원고의 조회이고, 결제 횟수는 결제사의 기록에서 센다.
const audit = async () => {
  const [sum] = await watch.rows(codeOf('재고, 주문, 합계를 한 번에 맞춰 보기'));
  const over = await watch.rows(statements('한도를 넘은 회원 찾기', 3)[0]);
  const different = await watch.rows(statements('주문과 어긋난 합계 찾기', 3)[0]);
  const twice = await provider.rows('SELECT order_id FROM charge GROUP BY 1 HAVING count(*) > 1');
  const { keyless } = await watch.one(`SELECT count(*)::int AS keyless FROM orders o FULL JOIN order_request r ON r.order_id = o.id WHERE r.order_id IS NULL OR o.id IS NULL`);
  const [stock, held, totals] = [sum.stock, sum.held, sum.totals].map(Number);
  return { stock, held, totals, different: different.length, over: over.length, twice: twice.length, keyless };
};

// 일어날 일을 모두 섞어 설계 하나에 보낸다. 주문 번호는 줄마다 다른 구간을 쓴다.
const mixed = async (flaw) => {
  if (flaw === 'WHERE로만 한도') await watch.rows('ALTER TABLE purchase_total DROP CONSTRAINT purchase_limit');
  await reset();
  const { gate, open } = held();
  const called = [];
  const SPECIAL = { 5000: async () => '거절', 6000: async () => { throw new Error('시간 초과'); } };
  const charge = async (id) => {
    called.push(id);
    await provider.rows('INSERT INTO charge VALUES ($1)', [id]);
    if (id >= 2000 && id < 3000) await gate;
    return SPECIAL[id] ? SPECIAL[id]() : '승인';
  };
  const shop = openShop({ ...openPool(10), payments: { charge }, flaw });
  const send = (n, first, one) => repeat(n, (i) => shop.order({ id: first + i, key: `k-${first + i}`, quantity: 1, ...one(i) }));
  const kill = (place, req) => {
    const { signal, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('./pay.mjs', import.meta.url)), place, JSON.stringify(req), flaw ?? ''], { encoding: 'utf8' });
    if (signal !== 'SIGKILL') throw new Error(`정한 자리에서 죽지 않음: ${stderr}`);
  };
  const rows = {};
  const record = async (name, first, said) => { rows[name] = [`${said.length}건`, `${await ordersOf(first, first + 999)}건`, `${await chargesOf(first, first + 999)}번`, said]; };

  const ordinary = await Promise.all(send(40, 1000, (i) => ({ customer: 1000 + i })));
  const same = send(5, 2000, () => ({ customer: 101, key: 'same' }));
  // 상태로 답하는 설계는 넷이 먼저 끝난다. 다시 부르는 설계는 다섯 모두 결제사에서 멈춘다.
  let finished = 0;
  same.forEach((one) => one.then(() => { finished += 1; }));
  await waitUntil(() => finished + called.filter((id) => id >= 2000).length === 5, '같은 키의 다섯 요청');
  open();
  await record('같은 키', 2000, await Promise.all(same));
  await record('첫 구매 1개씩, 다른 키', 3000, await Promise.all(send(5, 3000, () => ({ customer: 102 }))));
  await record('첫 구매 3개', 4000, await Promise.all(send(1, 4000, () => ({ customer: 103, quantity: 3 }))));
  await record('결제 거절', 5000, await Promise.all(send(1, 5000, () => ({ customer: 104, quantity: 2 }))));
  await record('결제사의 답이 없음', 6000, await Promise.all(send(1, 6000, () => ({ customer: 105 }))));
  kill('시작 전', { id: 7000, key: 'dead-1', customer: 106, quantity: 2 });
  kill('부른 뒤', { id: 8000, key: 'dead-2', customer: 107, quantity: 1 });
  await Promise.all([6000, 7000, 8000].map(late));
  const expired = await Promise.all([6000, 7000, 8000].map(shop.expire));
  await record('결제 시작 전에 종료', 7000, ['없음']);
  await record('결제 부른 뒤 종료', 8000, ['없음']);
  const { stock: left } = await audit();
  const last = await Promise.all(send(75, 9000, (i) => ({ customer: 9000 + i })));
  await record(`남은 ${left}개에 1개씩`, 9000, last);
  // 끝난 주문에 같은 키가 다시 와도 결제는 늘지 않는다. 합계가 돌아온 회원은 한도만큼 다시 살 수 있다(재고가 있을 때).
  const before = await chargesOf(0, 99999);
  const states = await Promise.all([[101, 'same'], [104, 'k-5000'], [105, 'k-6000'], [106, 'dead-1'], [107, 'dead-2']].map(
    ([customer, key], i) => (flaw ? null : shop.order({ id: 20000 + i, customer, key, quantity: 1 }))));
  const resent = await chargesOf(0, 99999) - before;
  const audited = await audit();
  const jobs = await watch.rows('SELECT kind, count(*)::int AS n FROM job GROUP BY 1 ORDER BY 1');
  const paid = (await watch.one(`SELECT count(*)::int AS n FROM payment WHERE state = 'paid'`)).n;
  await watch.rows(`UPDATE stock SET quantity = 4`);
  const rebuy = await Promise.all([104, 106].map((customer, i) => shop.order({ id: 30000 + i, customer, key: `again-${i}`, quantity: 2 })));
  return { ordinary: ordinary.filter((s) => s === 'paid').length, rows, expired, states, resent, audited, jobs, paid, rebuy };
};

// 만료와 결제 시작을 겹친다. 재고, 합계, 상태가 함께 움직이는지 본다.
const race = async (first, end) => {
  await reset();
  const shop = openShop({ ...openPool(1), payments: {} });
  await shop.reserve({ id: 1, customer: 42, key: 'race', quantity: 2 });
  await late(1);
  const sql = { start: [startSql(1)], expire: releaseSql(1) };
  const second = { start: 'expire', expire: 'start' }[first];
  const [a, b] = [await session('first'), await session('second')];
  const rest = async (conn, side, changed) => { if (changed) for (const next of sql[side].slice(1)) await conn.rows(next); };
  for (const conn of [a, b]) await conn.rows('BEGIN');
  const one = (await a.rows(sql[first][0])).length;
  await rest(a, first, one);
  const waiting = b.rows(sql[second][0]);
  await waitBlocked(watch, b.pid);
  await a.rows(end);
  const two = (await waiting).length;
  await rest(b, second, two);
  await b.rows('COMMIT');
  const { stock, held, totals } = await audit();
  const { state } = await watch.one('SELECT state FROM payment WHERE order_id = 1');
  return [one, two, state, stock, held, totals];
};

// 같은 회원의 새 주문과 만료 작업. cross는 만료 작업이 재고부터 되돌린다.
const lockOrder = async (mode) => {
  await reset();
  await openShop({ ...openPool(1), payments: {} }).reserve({ id: 1, customer: 42, key: 'old', quantity: 1 });
  await late(1);
  const [order, expirer] = [await session('order'), await session('expirer')];
  const { key, total, order: save, item, payment, job, stock } = reserveSql({ id: 2, customer: 42, key: 'new', quantity: 1 });
  const [state, returnTotal, cancel, returnStock] = releaseSql(1);
  for (const conn of [order, expirer]) await conn.rows('BEGIN');
  for (const sql of [key, total, save, item, payment, job]) await order.rows(sql);
  await expirer.rows(state);
  const results = [];
  if (mode === 'cross') {
    await expirer.rows(returnStock);
    const waiting = order.run(stock);
    await waitBlocked(watch, order.pid);
    results.push(...await Promise.all([waiting, expirer.run(returnTotal)]));
  } else {
    const waiting = expirer.run(returnTotal);
    await waitBlocked(watch, expirer.pid);
    results.push(await order.run(stock));
    await order.rows('COMMIT');
    results.push(await waiting);
    for (const sql of [cancel, returnStock]) results.push(await expirer.run(sql));
    await expirer.rows('COMMIT');
  }
  const codes = results.map((r) => r.code ?? '성공');
  if (mode === 'cross') await Promise.all([order.run('ROLLBACK'), expirer.run('ROLLBACK')]);
  return { codes, audited: await audit() };
};

// 규칙을 지킨 두 회원의 주문을 SERIALIZABLE에서 겹친다.
const serializable = async () => {
  await reset();
  const [a, b] = [await session('a'), await session('b')];
  for (const conn of [a, b]) await conn.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
  const [one, two] = [1, 2].map((id) => Object.values(reserveSql({ id, customer: id, key: `s-${id}`, quantity: 1 })));
  for (const sql of one) await a.rows(sql);
  for (const sql of two.slice(0, -1)) await b.rows(sql);
  const waiting = b.run(two.at(-1));
  await waitBlocked(watch, b.pid);
  await a.rows('COMMIT');
  return (await waiting).code;
};

// 한도의 두 조건. noCheck는 CHECK를 뺀 테이블이다.
const limit = async (mode) => {
  if (mode === 'noCheck') await watch.rows('ALTER TABLE purchase_total DROP CONSTRAINT purchase_limit');
  const add = async (customer, quantity) => {
    const seen = await outcome(watch.client.query(reserveSql({ id: 1, customer, key: 'x', quantity }).total));
    return seen.code ?? (seen.count ? '저장됨' : '0줄');
  };
  await reset();
  const first = await add(1, 3);
  await add(2, 1);
  const over = await add(2, 2);
  return [first, over, await add(2, 1)];
};

// 상품 둘을 담은 주문 둘과 예약을 푸는 작업. sorted면 합계와 재고를 저마다 번호순으로 고친다.
const bundle = async (mode) => {
  await reset();
  await watch.rows('INSERT INTO stock (product_id, updated_at, warehouse_id, quantity) VALUES (8, now(), 1, 100)');
  await watch.rows('INSERT INTO purchase_total VALUES (3, 7, 1), (3, 8, 1)');
  const total = (customer, product, n) => (n > 0
    ? statementTotal(customer, product, n) : `UPDATE purchase_total SET quantity = quantity - 1 WHERE customer_id = ${customer} AND product_id = ${product}`);
  const statementTotal = (customer, product, n) => reserveSql({ id: 1, customer, key: 'x', quantity: n }).total.replace(`(${customer}, 7,`, `(${customer}, ${product},`);
  const stock = (product, n) => `UPDATE stock SET quantity = quantity - ${n} WHERE product_id = ${product}`;
  const side = (customer, cart, n) => {
    const products = mode === 'sorted' ? [...cart].sort() : cart;
    return [...products.map((p) => total(customer, p, n)), ...products.map((p) => stock(p, n))];
  };
  const conns = await Promise.all(['a', 'b', 'c'].map((name) => session(name)));
  const work = [side(1, [7, 8], 1), side(2, [8, 7], 1), side(3, [8, 7], -1)];
  // 문장 사이를 쉬어 셋이 모두 첫 재고 행을 쥔 채 둘째로 넘어가게 한다.
  const codes = await Promise.all(conns.map(async (conn, i) => {
    await conn.rows('BEGIN');
    for (const sql of work[i]) {
      const { code } = await conn.run(sql);
      if (code) { await conn.rows('ROLLBACK'); return code; }
      await sleep(150);
    }
    await conn.rows('COMMIT');
    return '성공';
  }));
  return { codes, left: (await watch.rows('SELECT quantity FROM stock ORDER BY product_id')).map((r) => r.quantity) };
};

// 결제 호출이 시간 제한에 걸린 뒤, 같은 키로 두 번 더 보낸다.
const timedOut = async () => {
  await reset();
  const logged = [];
  const charge = async (id) => {
    await provider.rows('INSERT INTO charge VALUES ($1)', [id]);
    throw Object.assign(new Error('시간 초과'), { code: 'ETIMEDOUT' });
  };
  const shop = openShop({ ...openPool(2), payments: { charge }, log: { error: (line) => logged.push(line) } });
  const states = [];
  for (const id of [1, 2, 3]) states.push(await shop.order({ id, customer: 42, key: 'slow', quantity: 1 }));
  await late(1);
  const { stock, held, totals } = await audit();
  return { states, charges: await chargesOf(1, 3), logged, expired: await shop.expire(1), stock, held, totals };
};

// 판매하는 동안 결제사에 되풀이해 묻는다. refuse는 "기록 없음"을 거절로 다루고, wait는 그대로 두었다 다시 묻는다.
const settle = async (mode) => {
  await reset();
  const refused = new Set();
  const sent = [];
  const arrive = async (id, ms) => { await sleep(ms); await provider.rows('INSERT INTO charge VALUES ($1)', [id]); };
  const give = () => { throw Object.assign(new Error('시간 초과'), { code: 'ETIMEDOUT' }); };
  // 열에 하나는 닿지 못하고, 셋은 늦게 닿고, 하나는 거절되고, 나머지는 바로 승인된다.
  const FATES = [give, ...repeat(3, () => (id) => { sent.push(arrive(id, 300)); give(); }), (id) => { refused.add(id); give(); }];
  const charge = async (id) => { const fate = FATES[id % 10]; if (fate) return fate(id); await arrive(id, id % 7); return '승인'; };
  const shop = openShop({ ...openPool(8), payments: { charge } });
  const answers = { 승인: 0, 거절: 0, 없음: 0 };
  const ask = async (id) => (refused.has(id) ? '거절' : ((await chargesOf(id, id)) ? '승인' : '없음'));
  const ENDINGS = { 승인: shop.confirm, 거절: shop.refuse, 없음: (id) => (mode === 'refuse' ? shop.refuse(id) : null) };
  const sweep = async () => {
    for (const { id } of await watch.rows(`SELECT order_id::int AS id FROM payment WHERE state = 'requesting'`)) {
      const said = await ask(id);
      answers[said] += 1;
      await ENDINGS[said](id);
    }
  };
  let selling = true;
  const sale = (async () => {
    for (const wave of repeat(12, (i) => i)) {
      await Promise.all(repeat(15, (i) => shop.order({ id: wave * 15 + i + 1, customer: wave * 15 + i + 1, key: `s-${wave}-${i}`, quantity: 1 })));
      await sleep(40);
    }
    selling = false;
  })();
  while (selling) { await sweep(); await sleep(20); }
  await sale;
  await Promise.all(sent);
  await sweep();
  const states = Object.fromEntries((await watch.rows('SELECT order_id::int AS id, state FROM payment')).map(({ id, state }) => [id, state]));
  const charged = (await provider.rows('SELECT order_id::int AS id FROM charge')).map(({ id }) => id);
  const unpaid = charged.filter((id) => states[id] !== 'paid').length;
  const waiting = Object.entries(states).filter(([, state]) => state === 'requesting').map(([id]) => Number(id) % 10);
  return { answers, charged: charged.length, unpaid, waiting: [...new Set(waiting)], audited: await audit() };
};

// 결제를 시작하기 전에 앱이 죽은 주문에 같은 키가 한꺼번에 다시 온다.
const resume = async () => {
  await reset();
  const charge = async (id) => { await provider.rows('INSERT INTO charge VALUES ($1)', [id]); return '승인'; };
  const shop = openShop({ ...openPool(5), payments: { charge } });
  await shop.reserve({ id: 1, customer: 42, key: 'dead', quantity: 2 });
  const states = await Promise.all(repeat(5, (i) => shop.order({ id: 10 + i, customer: 42, key: 'dead', quantity: 2 })));
  return { states: [...new Set(states)], charges: await chargesOf(1, 99), audited: await audit() };
};

// 결제사 기록과 결제 상태를 견준다. 승인된 지 정한 시간이 지난 것만 보는 조건을 켜고 끈다.
const compare = async () => {
  await reset();
  const { gate, open } = held();
  const charge = async (id) => { await provider.rows('INSERT INTO charge VALUES ($1)', [id]); if (id <= 5) await gate; return '승인'; };
  const shop = openShop({ ...openPool(8), payments: { charge } });
  const look = async (age) => {
    const approved = (await provider.rows(`SELECT order_id::int AS id FROM charge WHERE approved_at < now() - $1::interval`, [age])).map(({ id }) => id);
    return watch.rows(`SELECT order_id::int AS id, state FROM payment WHERE order_id = ANY($1) AND state <> 'paid' ORDER BY 1`, [approved]);
  };
  const orders = repeat(8, (i) => shop.order({ id: i + 1, customer: i + 1, key: `c-${i}`, quantity: 1 }));
  await waitUntil(async () => await chargesOf(1, 5) === 5, '승인 다섯');
  await Promise.all(orders.slice(5));
  const during = { any: (await look('0 s')).length, old: (await look('5 min')).length };
  // 1번은 결과를 저장하지 못한 채 오래됐고, 2번은 실패로 풀린 뒤다.
  await provider.rows(`UPDATE charge SET approved_at = now() - interval '10 min' WHERE order_id IN (1, 2)`);
  await shop.refuse(2);
  const stuck = await look('5 min');
  open();
  await Promise.all(orders);
  return { during, stuck };
};

// 결제 상태마다 기한이 지났을 때 재고가 돌아오는지 본다. 이름은 원고의 표와 같다.
const endings = async () => {
  await reset();
  const shop = openShop({ ...openPool(1), payments: {} });
  const stock = async () => (await audit()).stock;
  const PATHS = { '결제 대기': [], '결제 요청 중': ['start'], '결제 실패': ['start', 'refuse'], 만료: ['expire'], '결제 완료': ['start', 'confirm'] };
  const DO = { start: (id) => watch.rows(startSql(id)), refuse: shop.refuse, confirm: shop.confirm, expire: async (id) => { await late(id); await shop.expire(id); } };
  const seen = {};
  for (const [i, [name, path]] of Object.entries(PATHS).entries()) {
    const id = i + 1;
    await shop.reserve({ id, customer: id, key: `e-${id}`, quantity: 1 });
    const reservedStock = await stock();
    for (const step of path) await DO[step](id);
    const returned = await stock() - reservedStock;
    await late(id);
    const byExpiry = await shop.expire(id);
    const kept = name === '결제 완료' ? '팔림' : '그대로 둠';
    const already = name === '만료' ? '되돌렸음' : '바로 되돌림';
    seen[name] = byExpiry ? '기한 뒤 되돌림' : (returned ? already : kept);
  }
  return seen;
};

// 합계를 모르는 옛 코드의 예약이 남은 채 새 코드로 바꾼다. moved면 다시 열기 전에 남은 예약을 합계로 옮긴다.
const oldCode = async (moved, fresh = 1) => {
  await reset();
  const { transaction } = openPool(1);
  const old = reserveSql({ id: 1, customer: 42, key: 'old', quantity: 2 });
  await transaction(async (run) => { for (const sql of [old.key, old.order, old.item, old.payment, old.job, old.stock]) await run(sql); });
  if (moved) await watch.rows(`INSERT INTO purchase_total SELECT o.customer_id, i.product_id, sum(i.quantity) FROM orders o JOIN order_item i ON i.order_id = o.id WHERE o.status <> 'cancelled' GROUP BY 1, 2`);
  const shop = openShop({ transaction, payments: {} });
  const said = fresh ? await shop.reserve({ id: 2, customer: 42, key: 'new', quantity: fresh }) : null;
  const { over } = await audit();
  await late(1);
  const expired = await shop.expire(1).catch((error) => error.code);
  const { stock, held: kept, totals } = await audit();
  return { said, over, expired, stock, held: kept, totals };
};

// 첫 요청이 승인을 기다리는 사이에 직원이 그 주문을 실패로 정리한다.
const lateApproval = async () => {
  await reset();
  const { gate, open } = held();
  let called = false;
  const shop = openShop({ ...openPool(2), payments: { charge: async () => { called = true; await gate; return '승인'; } } });
  const first = shop.order({ id: 1, customer: 42, key: 'late', quantity: 2 });
  await waitUntil(() => called, '결제사를 부름');
  await shop.refuse(1);
  open();
  const state = await first;
  const [claim] = statements('기한과 번호를 남기며 가져가기', 8);
  const mine = claim.replace("status = 'pending'", "status = 'pending' AND kind = 'order-received'");
  const taken = [(await watch.rows(mine)).length, (await watch.rows(mine)).length];
  const left = (await watch.rows(`SELECT kind FROM job WHERE status = 'pending'`)).map((row) => row.kind);
  const { stock, held: kept, totals } = await audit();
  return { state, stock, held: kept, totals, taken, left, kinds: (await watch.rows('SELECT kind FROM job ORDER BY kind')).map((row) => row.kind) };
};

// 재고를 조각으로 나눈 설계. 9장의 문장으로 한 바퀴 돌고, 풀 때는 고른 조각과 상관없이 0번에 더한다.
const shards = async () => {
  for (const sql of statements('재고 1,000개를 조각 10개로', 9)) await watch.rows(sql);
  await watch.rows('UPDATE stock_shard SET quantity = 10');
  const CHOSEN = evaluate('고른 조각이 비면 다른 조각에서', 'TAKE_SHARD', {}, 9).replace('$1', '7');
  const { transaction } = openPool(10);
  const from = (shard, need) => `${CHOSEN.replace('shard = $2', `shard = ${shard}`).replace('quantity - 1', `quantity - ${need}`).replace('>= 1', `>= ${need}`)} RETURNING shard`;
  const walk = async (run, chosen, need) => {
    for (const shard of repeat(10, (i) => (chosen + i) % 10))
      if ((await run(from(shard, need))).length) return need;
    return 0;
  };
  // 1개와 2개가 섞이면 40P01이 날 수 있다. 그때는 트랜잭션을 처음부터 다시 실행한다.
  const take = async (i, need, left = 10) => {
    try { return await transaction((run) => walk(run, (i * 7) % 4, need)); } catch (error) {
      if (error.code !== '40P01' || left === 0) throw error;
      return take(i, need, left - 1);
    }
  };
  const sell = async (n, needOf = () => 1) => (await Promise.all(repeat(n, (i) => take(i, needOf(i))))).reduce((sum, got) => sum + got, 0);
  const mixed = await sell(80, (i) => 1 + (i % 2));
  const summed = mixed + (await watch.one('SELECT sum(quantity)::int AS n FROM stock_shard WHERE product_id = 7')).n;
  const first = mixed + await sell(20);
  await transaction((run) => run('UPDATE stock_shard SET quantity = quantity + 5 WHERE product_id = 7 AND shard = 0'));
  return { summed, first, afterReturn: await sell(20), left: (await watch.one('SELECT sum(quantity)::int AS n FROM stock_shard')).n };
};

// 판매 중에 되풀이해 맞춰 봐도 늘 맞는지 본다.
const duringSale = async () => {
  await reset();
  const shop = openShop({ ...openPool(8), payments: { charge: async (id) => (id % 3 ? '승인' : '거절') } });
  let selling = true;
  const sale = Promise.all(repeat(150, (i) => shop.order({ id: i + 1, customer: i % 60, key: `d-${i}`, quantity: 1 }))).then(() => { selling = false; });
  const seen = [];
  while (selling) { const { stock, held, totals, different } = await audit(); seen.push([stock + held, held - totals, different].join()); }
  await sale;
  return { looked: seen.length, kinds: [...new Set(seen)] };
};

// 알림 작업을 8장의 문장으로 가져간다. 기한이 지나 두 워커가 같은 작업을 들어도 결과는 한 번만 남는다.
const notice = async () => {
  await reset();
  await openShop({ ...openPool(1), payments: {} }).reserve({ id: 1, customer: 42, key: 'notice', quantity: 1 });
  const [claim] = statements('기한과 번호를 남기며 가져가기', 8);
  const [, reclaim] = statements('완료 표시와 되찾기', 8);
  const finishPoint = evaluate('결과와 완료 표시를 함께 커밋하기', 'finishPoint', { commitIf }, 8);
  const workers = [await session('워커 1'), await session('워커 2')];
  const first = await workers[0].one(claim);
  const leased = (await watch.one('SELECT lease_until > now() AS ok FROM job')).ok;
  await watch.rows(`UPDATE job SET lease_until = now() - interval '1 s'`);
  await watch.rows(reclaim);
  const second = await workers[1].one(claim);
  const counts = [];
  for (const [i, taken] of [first, second].entries()) {
    const done = await finishPoint(workers[i].client, { id: taken.id, attempt: taken.attempt, customerId: 42 });
    counts.push(Number(done));
  }
  return { leased, counts, amount: (await watch.one('SELECT amount FROM customer_point')).amount };
};

const reserved = async () => Number((await watch.one(`SELECT sum(setting::int) AS n FROM pg_settings WHERE name IN ('superuser_reserved_connections', 'reserved_connections')`)).n);
const settings = async () => ({ max: Number((await watch.one('SHOW max_connections')).max_connections), reserved: await reserved() });

const [name, ...args] = process.argv.slice(2);
const SCENES = { mixed, race, lockOrder, serializable, limit, bundle, timedOut, settle, resume, compare, endings, oldCode, noTotal: () => oldCode(undefined, 0), enoughTotal: () => oldCode(undefined, 2), lateApproval, shards, duringSale, notice, settings };
report(await SCENES[name](...args));
process.exit(0);
