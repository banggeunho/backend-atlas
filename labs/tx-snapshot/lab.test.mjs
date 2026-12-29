// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 결과를 다시 확인한다. TX_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { connect, dataBytes, startServer } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';

const TEN = [10, 300_000];
const ELEVEN = [11, 340_000];
let server;
let on;

before(async () => {
  server = await startServer({ name: 'node-pg-tx-snapshot', image: process.env.TX_IMAGE, lifetime: 85 });
  const [a, b, watch] = await Promise.all([connect(server), connect(server), connect(server)]);
  on = { a, b, watch };
  await s.prepare(server, watch);
  console.log('서버', await watch.value('SHOW server_version'));
});
after(() => {
  if (!server) return;
  console.log(`디스크 ${Math.round(dataBytes(server) / 1024 ** 2)}MiB`);
  server.stop();
});
beforeEach(() => s.reset(on.watch));

test('두 조회 사이에 커밋된 주문은 READ COMMITTED의 둘째 조회에만 보인다', async () => {
  assert.deepEqual(await s.readTwice(on, { level: s.RC }), { list: TEN, total: ELEVEN });
  await s.reset(on.watch);
  assert.deepEqual(await s.readTwice(on, { level: s.RR }), { list: TEN, total: TEN });
});

test('BEGIN 뒤라도 첫 조회 전에 커밋됐으면 두 수준 모두에서 보인다', async () => {
  for (const level of [s.RC, s.RR]) {
    await s.reset(on.watch);
    assert.deepEqual(await s.readTwice(on, { level, when: 'beforeFirst' }), { list: ELEVEN, total: ELEVEN });
  }
});

test('새 주문이 롤백되면 언제 넣었든 두 수준 모두 10건 그대로다', async () => {
  for (const when of ['between', 'beforeFirst'])
    for (const level of [s.RC, s.RR])
      assert.deepEqual(await s.readTwice(on, { level, when, end: 'ROLLBACK' }), { list: TEN, total: TEN });
});

test('REPEATABLE READ: 나중에 들어온 행은 UPDATE에도 보이지 않아 0행이고, 보이던 행이 지워졌으면 40001이다', async () => {
  const update = (id) => on.b.run(`UPDATE orders SET total_amount = 1 WHERE id = ${id} RETURNING id`);
  await on.b.query(s.begin(s.RR));
  await on.b.query('SELECT count(*) FROM orders');
  await on.a.query(s.insertOrder());
  await on.a.query('DELETE FROM orders WHERE id = 101');
  const { code, rows } = await update(111);
  assert.deepEqual([code, rows.length], ['00000', 0]);
  assert.equal((await update(101)).code, '40001');
  await on.b.query('ROLLBACK');
});

test('넣은 때가 아니라 커밋한 때가 정한다', async () => {
  assert.deepEqual(await s.readAroundOpenInsert(on, s.RC), { open: 10, committed: 11 });
  await s.reset(on.watch);
  assert.deepEqual(await s.readAroundOpenInsert(on, s.RR), { open: 10, committed: 10 });
});

test('기본값은 READ COMMITTED이고, READ UNCOMMITTED도 커밋 전의 값을 보지 않는다', async () => {
  assert.equal(await on.watch.value("SELECT boot_val FROM pg_settings WHERE name = 'default_transaction_isolation'"), 'read committed');
  assert.deepEqual(await s.readAroundOpenInsert(on, 'READ UNCOMMITTED'), { open: 10, committed: 11 });
});

test('내가 바꾼 것은 커밋 전에도 내게 보인다', async () => {
  await on.a.query(s.begin(s.RR));
  await on.a.query('SELECT 1');
  await on.a.query(s.insertOrder());
  assert.equal(await on.a.value('SELECT count(*) FROM orders'), '11');
  assert.equal(await on.b.value('SELECT count(*) FROM orders'), '10');
  await on.a.query('ROLLBACK');
});

test('스냅샷 셋은 재고 한 행의 버전 셋을 하나씩 고른다', async () => {
  const links = await Promise.all(Array.from({ length: 6 }, () => connect(server)));
  const result = await s.threeVersions({ writers: links.slice(0, 3), readers: links.slice(3), watch: on.watch });
  assert.equal(result.two, 101);
  assert.deepEqual(result.snapshots, ['100:100:', '101:103:101', '103:103:']);
  assert.deepEqual(result.seen, [[result.tuples[0][0], 100, 10], [100, 101, 9], [101, 0, 8]]);
  assert.deepEqual(result.tuples.map(([, xmax]) => xmax), [100, 101, 0]);
  links.forEach((link) => link.close());
});

test('잠그기만 해도 xmax에 번호가 적히고, 다른 연결에는 그대로 보인다', async () => {
  await on.a.query('BEGIN');
  await on.a.query('SELECT * FROM stock FOR UPDATE');
  const id = await on.a.value('SELECT pg_current_xact_id()');
  assert.deepEqual(await on.b.query('SELECT xmax, quantity FROM stock'), [[id, '10']]);
  await on.a.query('COMMIT');
});

test('고친 트랜잭션이 롤백되면 xmax가 남아도 그대로 보이고, 새 버전은 보이지 않는다', async () => {
  await on.a.query('BEGIN');
  await on.a.query(s.sell);
  const id = await on.a.value('SELECT pg_current_xact_id()');
  await on.a.query('ROLLBACK');
  assert.deepEqual(await on.b.query('SELECT xmax, quantity FROM stock'), [[id, '10']]);
});

const CASES = [
  ['RC, 재고 10, 커밋', { level: s.RC, quantity: 10, end: 'COMMIT' }, { seen: 10, code: '00000', changed: 1, left: 8 }],
  ['RC, 재고 1, 커밋', { level: s.RC, quantity: 1, end: 'COMMIT' }, { seen: 1, code: '00000', changed: 0, left: 0 }],
  ['RC, 재고 1, 롤백', { level: s.RC, quantity: 1, end: 'ROLLBACK' }, { seen: 1, code: '00000', changed: 1, left: 0 }],
  ['RR, 재고 10, 커밋', { level: s.RR, quantity: 10, end: 'COMMIT' }, { seen: 10, code: '40001', changed: 0, left: 9 }],
  ['RR, 재고 10, 롤백', { level: s.RR, quantity: 10, end: 'ROLLBACK' }, { seen: 10, code: '00000', changed: 1, left: 9 }],
];
for (const [name, options, expected] of CASES)
  test(`고치기: ${name}`, async () => assert.deepEqual(await s.sellTogether(on, options), expected));

test('REPEATABLE READ: 앞 트랜잭션이 잠그기만 하고 커밋했으면 오류가 아니다', async () => {
  const first = 'SELECT * FROM stock WHERE product_id = 1 FOR UPDATE';
  assert.equal((await s.sellTogether(on, { level: s.RR, quantity: 10, end: 'COMMIT', first })).code, '00000');
});

test('REPEATABLE READ: 이미 커밋된 변경과 부딪히면 기다리지 않고 40001이다', async () => {
  await on.b.query(s.begin(s.RR));
  await on.b.query('SELECT quantity FROM stock');
  await on.a.query(s.sell);
  assert.equal((await on.b.run(s.sell)).code, '40001');
  await on.b.query('ROLLBACK');
});

test('문장이 시작할 때 조건에 맞지 않던 행은 다시 찾지 않는다', async () => {
  assert.deepEqual(await s.restockWhileSelling(on), { during: 0, after: 1 });
});

test('목록의 행을 모두 잠가도 새 주문은 들어온다', async () => {
  assert.deepEqual(await s.lockListThenRead(on), { saved: '00000', changed: '55P03', count: 11 });
});

const CHAPTER = new URL('../../content/transactions/01-snapshot.json', import.meta.url);
const skip = !existsSync(CHAPTER);
const chapter = () => JSON.parse(readFileSync(CHAPTER, 'utf8'));
const blocks = () => chapter().sections.flatMap((x) => x.blocks);
const source = (title) => {
  const found = blocks().filter((x) => x.code?.title.startsWith(title));
  assert.equal(found.length, 1, `한 곳이어야 함: ${title}`);
  return found[0].code.source;
};
const parts = (text) => text.split(';').map((x) => x.replace(/--.*$/gm, '').trim()).filter(Boolean);
const outputs = () => blocks().filter((x) => x.experiment).map((x) => x.experiment.output.split('\n').slice(1).map((l) => l.split('\t')));
const won = ([count, total]) => `${count}건, ${total.toLocaleString('en-US')}원`;

test('원고의 첫째 표는 원고의 SQL로 돌린 결과와 같다', { skip }, async () => {
  const [, list, total] = parts(source('정산 화면이 보낸'));
  const rows = [];
  const gaps = [];
  for (const [when, label] of [['between', '두 조회 사이'], ['beforeFirst', '첫 조회 전']])
    for (const level of [s.RC, s.RR]) {
      await s.reset(on.watch);
      const result = await s.readTwice(on, { level, when, list, total });
      rows.push([`${label}, ${level}`, `${result.list[0]}건`, `${result.total[0]}건`]);
      if (result.list[0] !== result.total[0]) gaps.push([result.list[1], result.total[1]]);
    }
  assert.deepEqual(outputs()[0], rows);
  const { reading } = blocks().find((x) => x.experiment).experiment;
  assert.deepEqual(gaps, [reading.match(/\d+,\d+(?=원)/g).map((x) => Number(x.replace(',', '')))]);
});

test('원고의 둘째 표는 원고의 UPDATE로 돌린 결과와 같다', { skip }, async () => {
  const [sql] = parts(source('조건부 UPDATE'));
  const rows = [];
  for (const [, options] of CASES) {
    const r = await s.sellTogether(on, { ...options, first: sql, second: sql });
    const end = options.end === 'COMMIT' ? '커밋' : '롤백';
    rows.push([`${options.level}, 재고 ${options.quantity}, A ${end}`, r.code === '00000' ? `${r.changed}행 바뀜` : `오류 ${r.code}`, `${r.left}개`]);
  }
  assert.deepEqual(outputs()[1], rows);
});

test('원고의 REPEATABLE READ 코드는 두 답이 같고, 읽기 전용이라 고치지 못한다', { skip }, async () => {
  const [open, list, total] = parts(source('한 시점으로'));
  await on.a.query(open);
  assert.equal((await on.a.query(list)).length, 10);
  await on.b.query(s.insertOrder());
  assert.deepEqual(await on.a.query(total), [['10', '300000']]);
  assert.equal((await on.a.run(s.sell)).code, '25006');
  await on.a.query('ROLLBACK');
});

test('원고의 한 문장은 도는 도중에 새 주문이 커밋돼도 목록과 합계가 맞는다', { skip }, async () => {
  const [one] = parts(source('목록과 합계를 한 문장'));
  const rows = await s.commitDuringStatement(on, one);
  assert.deepEqual([rows.length, ...new Set(rows.map((r) => r.slice(2).join()))], [10, '10,300000']);
  const now = await on.a.query(one);
  assert.deepEqual([now.length, now[0].slice(2)], [11, ['11', '340000']]);
});

test('원고의 세 값은 조회가 실제로 쓴 스냅샷을 보여 주고, 조회의 시점을 바꾸지 않는다', { skip }, async () => {
  const [total] = parts(source('두 조회에 덧붙일'));
  const list = total.replace('count(*), sum(total_amount)', 'id, total_amount');
  const probe = async (level, change, split) => {
    await s.reset(on.watch);
    await on.a.query(s.begin(level));
    const first = await on.a.query(list);
    if (split) for (const sql of ['COMMIT', s.begin(level)]) await on.a.query(sql);
    if (change) await on.b.query(change);
    const [second] = await on.a.query(total);
    await on.a.query('COMMIT');
    const [, , name, pid, snapshot] = first[0];
    return { name, counts: [first.length, Number(second[0])], samePid: pid === second[3], sameSnapshot: snapshot === second[4] };
  };
  assert.deepEqual(await probe(s.RC, s.insertOrder()), { name: 'read committed', counts: [10, 11], samePid: true, sameSnapshot: false });
  assert.deepEqual(await probe(s.RR, s.insertOrder()), { name: 'repeatable read', counts: [10, 10], samePid: true, sameSnapshot: true });
  assert.deepEqual(await probe(s.RC), { name: 'read committed', counts: [10, 10], samePid: true, sameSnapshot: true });
  // 이 테이블과 관계없는 변경만 있어도 스냅샷은 달라진다.
  assert.deepEqual(await probe(s.RC, s.sell), { name: 'read committed', counts: [10, 10], samePid: true, sameSnapshot: false });
  // 연결이 같아도 트랜잭션이 나뉘면 REPEATABLE READ에서도 어긋난다.
  assert.deepEqual(await probe(s.RR, s.insertOrder(), true), { name: 'repeatable read', counts: [10, 11], samePid: true, sameSnapshot: false });
});

test('원고의 스냅샷 보기 SQL은 그대로 실행된다', { skip }, async () => {
  for (const sql of parts(source('스냅샷과 행 버전'))) assert.equal((await on.a.run(sql)).code, '00000', sql);
});

test('원고의 상황, 그림의 스냅샷 번호, 오류 코드는 실험과 같다', { skip }, async () => {
  const { situation } = chapter();
  assert.deepEqual(situation.facts.slice(0, 2).map((f) => f.value), [won(TEN), won(ELEVEN)]);
  const figure = blocks().find((x) => x.figure?.answers.startsWith('스냅샷은 세 버전')).figure.diagram;
  assert.deepEqual(figure.states.map((x) => x.nodes.s.sub), ['100:100:', '101:103:101', '103:103:']);
  const picked = figure.states.map((x) => Object.keys(x.nodes).find((id) => x.nodes[id].tone === 'ok'));
  assert.deepEqual(picked.map((id) => figure.nodes.find((n) => n.id === id).label), ['10개', '9개', '8개']);
  const { code } = await s.sellTogether(on, { level: s.RR, quantity: 10, end: 'COMMIT' });
  const text = JSON.stringify({ ...chapter(), sources: [] });
  assert.deepEqual([...new Set(text.match(/\b\d{2}[A-Z0-9]\d{2}\b(?![,원])/g))], [code]);
});

const find = (pattern) => {
  const found = JSON.stringify(chapter()).match(pattern);
  assert.ok(found, `원고에 없음: ${pattern}`);
  return Number(found[1]);
};
test('표 밖의 숫자와 확인 문제의 정답도 실험과 같다', { skip }, async () => {
  const rolledBack = await s.readTwice(on, { level: s.RC, end: 'ROLLBACK' });
  assert.equal(find(/롤백하면 어느 쪽이든 (\d+)건 그대로/), rolledBack.total[0]);
  assert.equal(find(/새 주문은 저장됐고, 합계는 (\d+)건이었습니다/), (await s.lockListThenRead(on)).count);
  const [one] = parts(source('목록과 합계를 한 문장'));
  assert.equal(find(/목록과 합계는 모두 (\d+)건이었습니다/), (await s.commitDuringStatement(on, one)).length);
  await s.reset(on.watch);
  const answer = chapter().predict.options.find((x) => x.correct).text;
  assert.equal(Number(answer.match(/^(\d+)건/)[1]), (await s.readTwice(on, { level: s.RC })).total[0]);
});

test('고치기 그림의 마지막 재고는 실험과 같다', { skip }, async () => {
  const { states } = blocks().find((x) => x.figure?.answers.startsWith('B는 어디에서')).figure.diagram;
  const shown = (id) => Number(JSON.stringify(states.find((x) => x.id === id)).match(/B 커밋 뒤 재고 (\d+)/)[1]);
  for (const [id, end] of [['rc', 'COMMIT'], ['rcback', 'ROLLBACK']])
    assert.equal(shown(id), (await s.sellTogether(on, { level: s.RC, quantity: 10, end })).left);
});
