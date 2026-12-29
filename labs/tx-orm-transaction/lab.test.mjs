import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { answerOf, bookText, codeOf, experimentRows, factOf } from './book.mjs';

let lab;
const scene = (name) => lab.run('tx-orm-transaction/scenes.mjs', name);

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-orm-transaction' });
  lab.sqlFile('pg-common/schema.sql', { tables: 'stock,orders' });
  lab.sqlFile('tx-orm-transaction/schema.sql');
});
after(() => lab?.stop());

test('manager에서 꺼낸 객체만 트랜잭션과 같은 연결을 쓴다', async () => {
  assert.deepEqual(await scene('which'), {
    manager: true, 'manager.getRepository': true, 'manager.withRepository': true, injected: false, dataSource: false });
});

test('주입받은 Repository: 주문은 롤백되고 재고만 줄어든다', async () => {
  const { error, stock, orders, sent } = await scene('injected');
  assert.deepEqual([error.code, stock, orders], ['23514', 9, 0]);
  assert.deepEqual([factOf('저장된 주문'), factOf('재고')], [`${orders}건`, `10개에서 ${stock}개로`]);
  const inBook = codeOf('두 연결이 받은 SQL').split('\n').map((line) => line.replace(/^연결 /, '').replace(/ …|→ /g, '').replace(/ orders/, '').replace(/ +/g, ' '));
  assert.deepEqual(sent, inBook);
  assert.deepEqual(await scene('injectedOk').then((r) => [r.error, r.stock, r.orders]), [null, 9, 1]);
});

test('받은 manager: 함께 롤백되고, 성공하면 함께 저장된다', async () => {
  assert.deepEqual(await scene('passed').then((r) => [r.error.code, r.stock, r.orders]), ['23514', 10, 0]);
  assert.deepEqual(await scene('passedOk').then((r) => [r.error, r.stock, r.orders]), [null, 9, 1]);
  for (const name of ['passedShort', 'passedMissing'])
    assert.deepEqual(await scene(name).then((r) => [r.error.message, r.orders]), ['재고 부족', 0], name);
});

test('확인 문제: 이력만 밖에 두면 이력만 남는다', async () => {
  assert.deepEqual(await scene('logOutside').then((r) => [r.stock, r.orders, r.logs]), [10, 0, 1]);
  assert.match(answerOf(), /이력만/);
});

test('Promise.all: ROLLBACK 뒤의 UPDATE가 커밋되고 다음 문장은 앱 오류로 끝난다', async () => {
  const ordered = await scene('parallelOrdered');
  assert.equal(ordered.atRollback.at(-1), '1 ROLLBACK');
  assert.deepEqual(ordered.sent.slice(-2), ['1 ROLLBACK', '1 UPDATE stock']);
  assert.deepEqual([ordered.error.message, ordered.stock, ordered.orders, ordered.logs], ['이미 쓴 쿠폰', 9, 0, 0]);
  assert.equal(ordered.late.type, 'QueryRunnerAlreadyReleasedError');
  assert.ok(bookText.includes('`QueryRunnerAlreadyReleasedError`로 끝납니다'));
  for (const free of await scene('parallel')) {
    assert.deepEqual(free.sent, ordered.sent, '락으로 순서를 정하지 않아도 같다');
    assert.deepEqual(free.atRolledBack.slice(-2), ['1 ROLLBACK', '1 UPDATE stock'], 'UPDATE는 ROLLBACK의 답이 오기 전에 줄을 섰다');
  }
});

test('Promise.all: 순서를 바꾸면 이력만 남고, 실패가 없으면 모두 저장된다', async () => {
  const reversed = await scene('parallelReversed');
  assert.deepEqual([reversed.stock, reversed.orders, reversed.logs], [10, 0, 1]);
  assert.deepEqual(reversed.atRolledBack.slice(-3), ['1 UPDATE stock', '1 ROLLBACK', '1 INSERT INTO']);
  assert.deepEqual(await scene('parallelOk').then((r) => [r.error, r.stock, r.orders, r.logs]), [null, 9, 1, 1]);
});

test('하나씩 await하면 재고 차감을 시작하지 않는다', async () => {
  assert.deepEqual(await scene('sequential').then((r) => [r.error.message, r.stock, r.orders, r.logs]), ['이미 쓴 쿠폰', 10, 0, 0]);
  assert.deepEqual(await scene('sequentialOk').then((r) => [r.error, r.stock, r.orders, r.logs]), [null, 9, 1, 1]);
});

test('조회와 차감 사이에 재고가 바뀌면 주문을 거절한다. 확인을 빼면 0줄을 줄이고도 저장된다', async () => {
  const { deleted, soldOut } = await scene('interrupted');
  const seen = (r) => [r.error?.code ?? r.error?.message ?? null, r.stock, r.orders, r.logs];
  assert.deepEqual(seen(deleted.checked), ['재고 부족', null, 0, 0]);
  assert.deepEqual(seen(soldOut.checked), ['재고 부족', 0, 0, 0]);
  assert.deepEqual(seen(deleted.unchecked), [null, null, 1, 1]);
  assert.deepEqual(seen(soldOut.unchecked), ['23514', 0, 0, 0], '음수 재고는 CHECK가 막는다');
  assert.ok(bookText.includes('0줄을 줄였는데도 주문과 이력이 저장됩니다'));
});

test('원고의 로거: 풀에서 기다린 요청도 식별자와 실제로 저장한 연결 번호가 맞는다', async () => {
  const { passed, injected, askedApart, afterRollback } = await scene('sqlLogger');
  assert.deepEqual([passed.errors, passed.right, passed.same], [[], true, 12]);
  assert.ok(passed.mostWaiting > 0, '풀에서 기다린 요청이 있다');
  assert.deepEqual([injected.errors, injected.right, injected.same], [[], true, 0]);
  assert.deepEqual(afterRollback, [['실패한 주문', 'UPDATE'], ['다른 요청', 'SELECT']]);
  assert.equal(askedApart, true, '번호를 따로 물으면 저장한 연결과 다를 수 있다');
});

test('DB 오류가 먼저여도 ROLLBACK과 반환 사이에 보낸 문장은 커밋된다', async () => {
  const seen = async (name) => { const r = await scene(name); return [r.error.code, r.late?.code ?? r.late?.type ?? null, r.stock]; };
  const together = await seen('dbErrorTogether');
  assert.deepEqual(together, ['23514', '25P02', 10]);
  assert.ok(bookText.includes(`먼저 줄을 선 문장은 \`${together[1]}\``));
  assert.deepEqual(await seen('dbErrorDuringRollback'), ['23514', null, 9]);
  assert.deepEqual(await seen('dbErrorAfterRelease'), ['23514', 'QueryRunnerAlreadyReleasedError', 10]);
});

test('pg의 경고는 셋이 겹칠 때부터 나온다', async () => {
  assert.deepEqual(await scene('overlapWarning'), { two: 0, three: 1 });
});

test('원고의 첫 실험 표', async () => {
  const rows = [];
  const ways = { injected: '주입받은 Repository', passed: '받은 manager', parallel: '받은 manager, Promise.all', sequential: '받은 manager, 하나씩 await' };
  for (const [name, label] of Object.entries(ways)) {
    const { orders, stock } = [await scene(name)].flat()[0];
    rows.push([label, `${orders}건`, `${stock}개`]);
  }
  assert.deepEqual(experimentRows(0).slice(1), rows);
});

test('같은 행을 두 연결로 고치면 기다리기만 하고 데드락으로 잡히지 않는다', async () => {
  const { outer, inner, blockedByOuter, error, deadlocks } = await scene('sameRow');
  assert.deepEqual([outer.state, outer.wait_type], ['idle in transaction', 'Client']);
  assert.deepEqual([inner.state, inner.wait_type, blockedByOuter], ['active', 'Lock', true]);
  assert.deepEqual([error.code, deadlocks], ['55P03', 0]);
});

test('원고의 둘째 실험 표: 정리를 빠뜨린 QueryRunner', async () => {
  const holds = (r) => `${{ 'idle in transaction': '열림', 'idle in transaction (aborted)': '중단됨' }[r.state]}, ${r.xids ? '락을 쥠' : '락 없음'}`;
  const waits = (r) => (r.other === 'ok' ? '바로 지나감' : `기다리다 ${r.other}`);
  const rows = [];
  const left = await scene('leftOpen');
  assert.equal(left.state, 'idle in transaction');
  rows.push(['둘 다, 앱 오류', holds(left), waits(left)]);
  const failed = await scene('leftAborted');
  assert.equal(failed.state, 'idle in transaction (aborted)');
  assert.deepEqual([failed.other, failed.xids, failed.next], ['ok', 0, '25P02']);
  rows.push(['둘 다, DB 오류', holds(failed), waits(failed)]);
  const next = await scene('releasedOpen');
  rows.push(['롤백 빠뜨림', next.commit.sameConnection ? '열린 채 풀로' : '다른 연결', `커밋, 재고 ${next.commit.visible.stock}개`]);
  const pool = await scene('notReleased');
  assert.deepEqual(pool, { total: 5, idle: 0, waiting: 1, states: ['idle'] });
  rows.push(['반환 빠뜨림', pool.idle === 0 ? '풀 밖에서 쉼' : '풀에 있음', pool.waiting ? '풀에서 기다림' : '바로 지나감']);
  assert.deepEqual(experimentRows(1).slice(1), rows);
});

test('중단된 트랜잭션을 돌려주면 다음 두 요청이 실패하고, 둘째의 ROLLBACK이 정리한다', async () => {
  const { first, second, third, stock } = await scene('releasedAborted');
  assert.deepEqual([first, second, third, stock], ['25P02', '25P02', null, 10]);
});

test('원고의 버전은 실제로 설치한 버전이다', () => {
  const { packages } = JSON.parse(readFileSync(new URL('../tx-common/package-lock.json', import.meta.url), 'utf8'));
  assert.ok(bookText.includes(`TypeORM ${packages['node_modules/typeorm'].version}와 \`pg\` ${packages['node_modules/pg'].version}을 썼습니다`));
});

test('롤백 없이 돌려준 트랜잭션은 다음 요청이 끝낸다', async () => {
  const { commit, rollback, single } = await scene('releasedOpen');
  assert.ok([commit, rollback, single].every((r) => r.sameConnection));
  assert.deepEqual([commit.error, commit.visible.stock, commit.visible.orders], [null, 9, 1]);
  assert.deepEqual([rollback.visible.stock, rollback.visible.orders], [10, 0]);
  assert.deepEqual([single.error, single.visible.orders, single.session], [null, 0, 'idle in transaction']);
});

test('원고의 QueryRunner 코드는 어느 경로에서도 연결을 돌려준다', async () => {
  const results = await scene('runnerCode');
  assert.deepEqual(Object.fromEntries(Object.entries(results).map(([k, r]) => [k, [r.code ?? r.error, r.stock, r.idle]])), {
    ok: [null, 9, true], app: ['앱의 검사 실패', 10, true], db: ['23514', 10, true], start: ['22012', 10, true] });
});

test('DB 오류를 삼키면 성공으로 끝나지만 저장된 것은 없다', async () => {
  const { error, command, stock, orders, sent } = await scene('swallowed');
  assert.deepEqual([error, command, stock, orders, sent.at(-1)], [null, 'ROLLBACK', 10, 0, '1 COMMIT']);
});

test('롤백이 실패해도 처음 오류를 받는다', async () => {
  const { result, dbFailure, stock } = await scene('originalError');
  assert.deepEqual([result.message, stock], ['앱의 검사 실패', 10]);
  assert.deepEqual(dbFailure, { type: 'QueryFailedError', code: '23514', constraint: 'orders_total_amount_check' });
});

test('pool.query로 보낸 BEGIN은 연결을 빌린 다른 요청에 남는다', async () => {
  const { aloneSame, otherState, stock } = await scene('poolBegin');
  assert.deepEqual([aloneSame, otherState, stock], [true, 'idle in transaction', 9]);
});

test('원고의 실패 시험은 새는 코드를 정해진 주문에서 잡고 고친 코드에서 통과한다', async () => {
  assert.deepEqual(await scene('rollbackCheck'), {
    late: 2, lateUnsettled: 0, injected: [1], parallel: [2], reversed: [2], fixed: [0],
    withoutCoupon: 0, otherError: 2, otherErrorUnchecked: 0, withoutLog: 0 });
});

test('원고의 한 문장은 재고와 이력을 함께 바꾸고, 모자라면 둘 다 그대로다', async () => {
  const { enough, first, short, second } = await scene('oneStatement');
  assert.deepEqual([enough, first.stock, first.logs], [1, 8, 1]);
  assert.deepEqual([short, second.stock, second.logs], [0, 1, 1]);
});

test('원고의 진단은 닫지 않은 트랜잭션만 찾는다', async () => {
  const { quiet, early, late, whileActive, pids } = await scene('diagnosis');
  assert.deepEqual([quiet, early, whileActive], [[], [], []]);
  assert.deepEqual(late.map(({ pid, state }) => [pid, state]), [[pids.aborted, 'idle in transaction (aborted)'], [pids.open, 'idle in transaction']]);
});
