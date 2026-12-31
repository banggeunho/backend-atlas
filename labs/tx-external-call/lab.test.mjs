// 원고의 코드와 표를 읽어 그대로 실행하고 견준다. LAB_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { chapter, codeOf, JOB_TABLE, experimentTable, figureOf, text } from './book.mjs';
import { ANSWERS, NAMES } from './shop.mjs';

let lab;
const scene = (name, ...args) => lab.run('tx-external-call/scenes.mjs', name, ...args);
const KILLED = 137;

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-external-call' });
  lab.sqlFile('pg-common/schema.sql', { tables: 'stock,orders' });
  lab.sqlFile('tx-external-call/setup.sql');
  lab.sql(codeOf('결제 상태를 담는 테이블'));
  lab.sql(JOB_TABLE);
  lab.sql('CREATE DATABASE provider');
  lab.inDb('psql', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'provider', '-c', 'CREATE TABLE charge (order_id bigint)');
});
after(() => {
  if (!lab) return;
  console.log('데이터 디렉터리(MiB)', lab.dataMiB());
  lab.stop();
});

test('안에서 부르면 상품 조회까지 풀에서 기다리고, 밖에서 부르면 지나간다', async () => {
  const CASES = { '안, 상품이 모두 다름': ['inside', 'different'], '안, 모두 같은 상품': ['inside', 'same'], '밖, 모두 같은 상품': ['outside', 'same'] };
  const [head, ...rows] = experimentTable(0);
  assert.deepEqual(head, ['결제를 부른 곳', '결제 중', '락 대기', '풀 대기']);
  assert.deepEqual(rows.map(([place]) => place), Object.keys(CASES));
  for (const [place, ...expected] of rows) {
    const seen = await scene('crowd', ...CASES[place]);
    assert.deepEqual([seen.charging, seen.locks, seen.waiting].map(String), expected, place);
    const inside = CASES[place][0] === 'inside';
    assert.equal(seen.looked, !inside);
    assert.deepEqual([seen.idleInTransaction, seen.active], [inside ? seen.charging : 0, 0], 'DB에는 실행 중인 문장이 없다');
    assert.deepEqual([seen.diagnosed, seen.after], [inside ? seen.charging : 0, 0], '진단은 정상일 때 0행');
    assert.equal(seen.saved, 10);
  }
});

test('커밋 전에 내보내면 주문을 찾지 못하고, 롤백해도 작업이 남고, 캐시에는 옛 값이 남는다', async () => {
  const { commit, rollback, cacheBefore, cacheAfter } = await scene('early');
  assert.deepEqual(commit, { before: 0, after: 1, sent: 1 });
  const seenIn = (id) => figureOf('작업을 언제 내보내야 할까?').states.find((state) => state.id === id).events.find(({ from, to }) => from === 'd' && to === 'w').label;
  assert.deepEqual([seenIn('fast'), seenIn('after')], [`${commit.before}줄`, `${commit.after}줄`]);
  assert.deepEqual(rollback, { before: 0, after: 0, sent: 1 });
  assert.deepEqual([cacheBefore, cacheAfter], [100, 99]);
});

test('만료와 결제 시작이 겹치면 커밋한 한쪽만 1줄을 받고, 결제를 시작한 주문에는 예약이 있다', async () => {
  const seen = async (first, end) => { const r = await scene('race', first, end); return [r.first, r.second, r.state, r.stock]; };
  assert.deepEqual(await seen('start', 'COMMIT'), [1, 0, 'requesting', 99]);
  assert.deepEqual(await seen('expire', 'COMMIT'), [1, 0, 'expired', 100]);
  assert.deepEqual(await seen('start', 'ROLLBACK'), [1, 1, 'expired', 100]);
  assert.deepEqual(await seen('expire', 'ROLLBACK'), [1, 1, 'requesting', 99]);
  for (const { id, events } of figureOf('기한이 지나는 순간 결제를 시작하면?').states)
    assert.ok(events.some(({ from, to, label }) => from === 'd' && to === { start: 'x', expire: 's' }[id] && label === '0줄'), id);
});

test('같은 키: 상태를 바꾼 뒤 부르면 결제가 한 번, 바로 다시 부르면 두 번 나간다', async () => {
  const PLACES = { '부르기 전에 종료': '시작 전', '부른 뒤 종료': '부른 뒤' };
  let id = 1000;
  const send = async (place, mode) => {
    id += 1;
    if (!PLACES[place]) return scene('waitingOrder', mode, id, `key-${id}`);
    const { code, err } = await lab.start('tx-external-call/pay.mjs', [PLACES[place], id, `key-${id}`]);
    assert.equal(code, KILLED, err);
    return scene('resend', mode, id, `key-${id}`);
  };
  const [head, ...rows] = experimentTable(1);
  assert.deepEqual(head, ['첫 요청', '남은 상태', '바꾼 뒤 부름', '바로 다시 부름']);
  assert.deepEqual(rows.map(([place]) => place), [...Object.keys(PLACES), '응답을 기다리는 중']);
  for (const [place, state, ...expected] of rows) {
    const [kept, again] = [await send(place, 'state'), await send(place, 'again')];
    assert.deepEqual([NAMES[kept.before], NAMES[again.before]], [state, state], place);
    assert.deepEqual([kept, again].map((r) => `${r.charges}번`), expected, place);
    assert.equal(kept.answer, PLACES[place] === '시작 전' ? '완료' : '처리 중');
    if (kept.first) assert.deepEqual([kept.first, kept.last.answer, kept.last.charges], ['완료', '완료', 1]);
  }
});

test('결제를 시작하지 못한 주문에 같은 키가 겹쳐 다시 와도 결제는 한 번이다', async () => {
  await lab.start('tx-external-call/pay.mjs', ['시작 전', 2003, 'late-3']);
  const { said, charges, state } = await scene('resendTogether', 2003, 'late-3', 5);
  assert.deepEqual([charges, state], [1, 'paid']);
  assert.ok(said.includes('완료') && said.every((one) => ['완료', '처리 중'].includes(one)), said.join());
});

test('기록이 없다는 답에 바로 풀면 돈만 나가고, 나중에 다시 물으면 완료된다', async () => {
  assert.deepEqual(await scene('noRecord', 'refuse'), { first: '없음', second: '완료', again: '승인', charges: 1, stock: 0, state: 'failed', status: 'cancelled', jobs: 1 });
  assert.deepEqual(await scene('noRecord', 'wait'), { first: '없음', second: '품절', again: '승인', charges: 1, stock: 0, state: 'paid', status: 'paid', jobs: 1 });
});

test('부르기 전에 죽은 주문은 기한이 지나야 풀리고, 시작을 표시한 뒤 죽으면 부르지 않았어도 풀리지 않는다', async () => {
  lab.sql('UPDATE stock SET quantity = 100');
  await lab.start('tx-external-call/pay.mjs', ['시작 전', 2001, 'late-1']);
  assert.deepEqual(await scene('later', 2001, 'late-1'), { early: false, expired: true, returned: 1, answer: '만료', state: 'expired', status: 'cancelled' });
  await lab.start('tx-external-call/pay.mjs', ['시작 뒤', 2002, 'late-2']);
  const kept = await scene('later', 2002, 'late-2');
  assert.deepEqual([kept.expired, kept.returned, kept.state, kept.answer], [false, 0, 'requesting', '처리 중']);
  assert.equal((await scene('resend', 'state', 2002, 'late-2')).charges, 0);
});

test('승인, 거절, 응답 없음, 품절의 결과', async () => {
  const { paid, refused, unknown, soldOut, keys } = await scene('results');
  assert.deepEqual(paid, { said: '완료', again: '완료', calls: 1, logged: [], stock: 99, state: 'paid', status: 'paid', jobs: 1 });
  assert.deepEqual(refused, { said: '결제 실패', again: '결제 실패', calls: 1, logged: [], stock: 99, state: 'failed', status: 'cancelled', jobs: 0 });
  assert.deepEqual(unknown, { said: '처리 중', again: '처리 중', calls: 1, logged: [{ orderId: 21, code: 'ETIMEDOUT' }], stock: 98, state: 'requesting', status: 'pending', jobs: 0 });
  assert.deepEqual([soldOut, keys], ['품절', 0]);
  assert.equal(await scene('continued'), 1);
});

test('승인이 왔는데 다른 쪽이 먼저 끝냈으면 확인할 작업이 남는다. 이미 결제 완료면 남기지 않는다', async () => {
  assert.deepEqual(await scene('lateApproval', '정리'), { early: '처리 중', said: '처리 중', settled: '결제 실패', stock: 100, state: 'failed', status: 'cancelled', kinds: ['payment-check'] });
  assert.deepEqual(await scene('lateApproval', '승인'), { early: '완료', said: '완료', settled: '완료', stock: 99, state: 'paid', status: 'paid', kinds: ['order-mail'] });
});

test('이미 확정된 결제는 직원이 실패로 정리하려 해도 재고와 주문이 그대로다', async () => {
  assert.deepEqual(await scene('settleLate'), { said: '완료', settled: false, stock: 99, state: 'paid', status: 'paid', jobs: 1 });
});

test('예약을 풀 때 상품 번호 순서를 지키지 않으면 새 주문의 예약과 데드락이 난다', async () => {
  assert.deepEqual(await scene('releaseOrder', 8, 7), ['40P01', '끝남']);
  assert.deepEqual(await scene('releaseOrder', 7, 8), ['끝남', '끝남']);
});

test('상태도의 답과 본문의 이름이 실습의 상태와 같다', () => {
  const nodes = figureOf('같은 키가 다시 오면 무엇을 답할까?').nodes;
  assert.deepEqual(nodes.map(({ label, sub }) => [label, sub]).toSorted(), Object.keys(NAMES).map((state) => [NAMES[state], state === 'pending' ? '이어서 결제' : `답: ${ANSWERS[state]}`]).toSorted());
  assert.ok(text.includes(`값은 차례로 ${Object.values(NAMES).join(', ')}입니다`));
});

test('시간 제한마다 끊는 것이 원고의 표와 같다', async () => {
  const r = await scene('limits');
  assert.deepEqual(Object.values(r.defaults), ['0', '0', '0', '0']);
  const inBook = Object.fromEntries(figureOf('어느 시간 제한이 무엇을 끊을까?').rows.map((row) => [row.label.replaceAll(' ', ''), row.cells.map((c) => c.text ?? c)]));
  // 칸에는 "문장 취소, 55P03"처럼 끊긴 것과 오류 코드가 함께 있다.
  const inCell = (name) => inBook[name][1].split(', ');
  const codeIn = (name) => inCell(name)[1];
  const cut = ({ alive }) => (alive ? '문장 취소' : '연결 끊김');
  const BY_NAME = { lock_timeout: r.lock, statement_timeout: r.statement, idle_in_transaction_session_timeout: r.idle, transaction_timeout: r.transaction };
  for (const [name, seen] of Object.entries(BY_NAME)) assert.equal(inCell(name)[0], cut(seen), name);
  assert.ok(text.includes(`다음 문장은 \`${r.statement.next}\`로 거절됩니다`));
  assert.deepEqual(r.lock, { first: codeIn('lock_timeout'), next: '25P02', alive: 1 });
  assert.deepEqual(r.statement, { first: codeIn('statement_timeout'), next: '25P02', alive: 1 });
  assert.deepEqual(r.idle, { code: codeIn('idle_in_transaction_session_timeout'), alive: 0 });
  assert.deepEqual(r.transaction, { code: codeIn('transaction_timeout'), alive: 0 });
  assert.deepEqual(r.shorterWins, { code: '25P04', alive: 0 });
  assert.deepEqual(r.notThese, { code: null, alive: 1 });
  assert.deepEqual(r.query, { forgot: 'Query read timeout', still: 'active' });
  assert.match(r.pool, /timeout exceeded/);
});

test('결제를 안에 둔 채 끊기면 결제만 남는다. 풀은 새 연결을 준다', async () => {
  const r = await scene('cutWhilePaying');
  assert.deepEqual(r.shown, { s: '5s', i: '10s', t: '30s' });
  assert.deepEqual([r.charged, r.status, r.stock, r.lookup], [1, null, 100, 1]);
  assert.ok(r.failed);
});

test('빌려 간 연결이 끊기면 pg는 error를 받는 코드가 없을 때 프로세스가 끝난다', async () => {
  assert.deepEqual(await scene('deadClient', 'listen'), { inPool: 1, replaced: true, open: 1 });
  const { code, err } = await lab.start('tx-external-call/scenes.mjs', ['deadClient', 'none']);
  assert.notEqual(code, 0);
  assert.match(err, /Unhandled 'error' event|25P03/);
  assert.equal(await scene('deadIdle'), true);
});

test('멈춘 결제: 정상일 때 0행이고, 오래 멈춘 대기와 요청 중만 나온다', async () => {
  const { normal, stuck } = await scene('stuck');
  assert.deepEqual(normal, []);
  assert.deepEqual(stuck.sort(), [['pending', 1], ['requesting', 1]]);
});

test('계산: 필요한 연결의 평균과 쥔 시간', () => {
  const rate = Number(chapter.situation.facts.find((f) => f.label === '서버마다 주문').value.match(/\d+/)[0]);
  assert.match(text, new RegExp(`평균 ${Math.round(rate * 0.3)}개`));
  assert.match(text, new RegExp(`${rate * 3}개가 필요`));
  const sum = (state, tones) => state.rows.filter((r) => tones.includes(r.tone)).reduce((n, r) => n + r.value, 0).toLocaleString('en-US');
  for (const state of figureOf('나누면 무엇을 덜 쥘까?').states)
    assert.ok(state.note.includes(`연결 ${sum(state, ['bad', 'warn'])}ms, 재고 락 ${sum(state, ['bad'])}ms`), state.note);
});
