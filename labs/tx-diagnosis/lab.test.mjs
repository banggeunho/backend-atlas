// 사용: node --test lab.test.mjs : 다섯 장면을 만들고 원고의 표, 문장, 진단 순서와 견준다. LAB_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { blocks, chapter, codeOf, LINE, text } from './book.mjs';
import { readFileSync } from 'node:fs';
import { diagnose, diagnoseUnprepared } from './diagnose.mjs';

const NO_STAT_LOCK = (process.env.LAB_IMAGE ?? '').includes(':18') && 'pg_stat_lock은 19부터 있다';
const experiments = blocks.filter((x) => x.experiment).map((x) => x.experiment.output.split('\n').slice(1).map((line) => line.split('\t')));
const figures = [...blocks, ...blocks.map((x) => x.card).filter(Boolean)].map((x) => x.figure).filter(Boolean);
const rowsOf = (answers) => figures.find((x) => x.answers === answers).diagram.rows.map((r) => [r.label, ...r.cells.map((c) => c.text ?? c)]);
const says = (sentence) => assert.ok(text.includes(sentence), `원고에 없는 문장: ${sentence}`);
const seen = {};
let lab;
const kick = () => lab.sql("SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()");
const scene = async (...args) => {
  const name = args.join(' ');
  if (!seen[name]) { seen[name] = await lab.run('tx-diagnosis/scenes.mjs', ...args); kick(); }
  return seen[name];
};
const log = () => { const { stdout, stderr } = spawnSync('docker', ['logs', lab.db], { encoding: 'utf8' }); return stdout + stderr; };

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-diagnosis', settings: { max_prepared_transactions: 2 } });
  lab.sqlFile('pg-common/schema.sql', { tables: 'stock,orders' });
  lab.sqlFile('tx-diagnosis/setup.sql');
});
after(() => { if (lab) console.log('데이터 디렉터리(MiB)', lab.dataMiB()); lab?.stop(); });

test('원고의 실험 1: 세 장면은 요청의 마지막 기록만 다르다', async () => {
  const columns = [];
  for (const name of ['nested', 'external', 'leakedFull']) {
    const [first, later] = (await scene(name)).seen;
    const only = (key) => { const values = new Set(first.sessions.map((s) => s[key])); assert.equal(values.size, 1, `${name} ${key}`); return [...values][0]; };
    assert.equal(first.sessions.length, 5);
    assert.equal(only('state'), 'idle in transaction');
    assert.match(only('last_query'), /^UPDATE stock/);
    assert.deepEqual([first.heads, later.heads], [[], []]);
    assert.deepEqual([later.pool, later.locks, later.sessions], [first.pool, first.locks, first.sessions], '0.5초 뒤에도 같다');
    columns.push([`${first.pool.waiting}건`, `${first.pool.borrowed}개`, `${first.locks}건`, '열고 쉼', '재고 고침', only('stage')]);
  }
  const names = ['풀에서 대기', '빌려 간 연결', 'DB의 락 대기', '세션의 상태', '마지막 문장', '앱의 기록'];
  assert.deepEqual(experiments[0], names.map((name, i) => [name, ...columns.map((c) => c[i])]));
});

test('원고의 표: 다섯 원인의 락 대기와 줄의 맨 앞', async () => {
  const row = async (label, name, head) => {
    const [first, later] = (await scene(name)).seen;
    const next = !first.heads.length ? '없음' : first.heads[0].pid === later.heads[0].pid ? '그대로' : '바뀜';
    assert.ok(first.heads.length <= 1);
    return [label, `${first.locks}건`, first.heads.length ? head(first.heads[0]) : '없음', next];
  };
  const analyst = (h) => { assert.deepEqual([h.name, h.state, h.locks, h.blocked], ['analyst', 'idle in transaction', 'relation', 6]); return '통계 조회'; };
  const order = (h) => { assert.equal(h.state, 'idle in transaction'); assert.doesNotMatch(h.locks, /relation/); return h.stage === '응답' ? '끝난 요청' : '진행 중인 주문'; };
  assert.deepEqual(rowsOf('다섯 번의 신고는 무엇이 달랐을까?'), [
    await row('연결을 둘씩(14장)', 'nested'), await row('결제 대기(13장)', 'external'),
    await row('테이블 락(10장)', 'tableQueue', analyst), await row('닫지 않음(11장)', 'leakedLock', order), await row('한 행에 몰림(9장)', 'hotRow', order)]);
  says('여섯 세션이 이 하나를 기다립니다');
});

test('같은 상품에 겹친 결제 대기는 닫지 않은 트랜잭션과 기록으로만 갈린다', async () => {
  const [[pay], [leak]] = [(await scene('externalSameProduct')).seen, (await scene('leakedLock')).seen];
  const shape = (s) => [s.pool, s.locks, s.heads.map((h) => [h.state, h.blocked, h.locks])];
  assert.deepEqual(shape(pay), shape(leak));
  assert.deepEqual([pay.heads[0].stage, leak.heads[0].stage], ['결제사 호출', '응답']);
});

test('원고의 순서는 장면의 이름을 모른 채 원인을 맞히고, 정상은 정상이라고 한다', async () => {
  const expected = {
    nested: '연결을 둘씩(14장)', external: '결제 대기(13장)', leakedFull: '닫지 않음(11장)', notReleased: '반환하지 않음(11장)',
    externalSameProduct: '결제 대기(13장)', leakedLock: '닫지 않음(11장)', hotRow: '한 행에 몰림(9장)', tableQueue: '테이블 락(10장)', busyHead: '큰 배치(9장)',
    nestedSameProduct: '연결을 둘씩(14장)', aborted: '닫지 않음(11장)', busy: '정상(바쁨)',
  };
  for (const [name, cause] of Object.entries(expected)) assert.equal(diagnose((await scene(name)).seen), cause, name);
  const { seen: normal, errors } = await scene('fixed');
  for (const [name, one] of Object.entries(normal)) {
    assert.equal(diagnose([one, one]), '정상', name);
    assert.deepEqual([one.pool.waiting, one.locks, one.heads], [0, 0, []], name);
  }
  assert.deepEqual([normal.external.pool.borrowed, normal.hotRow.pool.borrowed], [0, 5]);
  assert.deepEqual([...new Set(errors)], ['쿠폰 오류']);
  says('결제사를 기다리는 동안에도 빌려 간 연결은 0개였습니다');
  says('연결 다섯 개가 모두 나가 있어도 `waiting`은 0입니다');
});

test('연결을 둘씩 쓰는 코드도 같은 상품이면 락의 줄로 보인다', async () => {
  const { seen: [first, later], errors, after: last } = await scene('nestedSameProduct');
  assert.deepEqual([first.locks, first.heads[0].state, first.heads[0].stage, later.heads[0].pid], [4, 'idle in transaction', '시작', first.heads[0].pid]);
  assert.deepEqual([errors.length, last.pool.waiting, last.locks], [1, 0, 0]);
  says('같은 상품이면 4건입니다');
});

test('바쁜 정상 서버는 한 번만 보면 연결을 둘씩 쓰는 코드와 같고, 다시 보면 요청이 모두 바뀐다', async () => {
  const [{ seen: [first, later], errors }, { seen: [stuck] }] = [await scene('busy'), await scene('nested')];
  const shape = (view) => view.sessions.map((x) => [x.state, x.waits_on, x.last_query, x.stage]);
  assert.deepEqual([shape(first), first.locks, first.heads, errors], [shape(stuck), stuck.locks, [], []]);
  assert.equal(later.sessions.filter((x) => first.sessions.some((y) => y.request === x.request)).length, 0);
  assert.equal(diagnoseUnprepared((await scene('busy', 'bare')).seen, { accessLog: true }), '정상(바쁨)');
  says(`주문 15건을 보내니 풀 대기 ${first.pool.waiting}건, 락 대기 ${first.locks}건`);
});

test('오류 뒤 롤백하지 않은 세션은 쿼리에 나오지만 요청 번호와 트랜잭션의 시각이 없다', async () => {
  const { seen: [first], unlocked, held } = await scene('aborted');
  assert.equal(first.sessions.length, 5);
  for (const x of first.sessions) assert.deepEqual([x.state, x.request, x.xact_start, x.last_query], ['idle in transaction (aborted)', 'order-1', null, 'SELECT 1 / 0']);
  assert.deepEqual([first.pool.borrowed, first.pool.waiting, unlocked, held], [5, 5, true, 0], '락은 풀렸고 연결만 묶여 있다');
  says('세션에는 **요청 번호가 없습니다**');
});

test('결제 중인 세션을 끊으면 재고는 되돌아가고 결제는 승인된다', async () => {
  const { atKill, approved, restored, errors } = await scene('payThenKill');
  assert.deepEqual([atKill, approved, restored, errors.length], ['결제사 호출', 1, 0, 1]);
  says('재고는 되돌아갔지만 결제는 그대로 승인됐습니다');
});

test('반환하지 않은 연결은 모두 idle이고 마지막 문장은 ROLLBACK이다', async () => {
  const [{ sessions, pool }] = (await scene('notReleased')).seen;
  assert.deepEqual([pool.borrowed, pool.waiting], [5, 5]);
  assert.ok(sessions.every((s) => s.state === 'idle' && s.last_query === 'ROLLBACK' && s.request === 'order-1'), '요청 번호는 롤백과 함께 사라진다');
});

test('원고의 실험 2: 맨 앞의 연결을 끊어야 줄이 풀린다', async () => {
  const r = await scene('leakedLock');
  assert.deepEqual([r.canceled.sent, r.terminated.sent, r.victimError], [true, true, '57014']);
  const last = r.after;
  assert.deepEqual([last.pool.waiting, last.locks, last.heads], [0, 0, []]);
  assert.deepEqual(r.errors, ['쿠폰 오류', '57014']);
  assert.deepEqual(experiments[1], [
    ['맨 앞의 문장을 취소', `${r.afterCancel.locks}건 그대로`, '변화 없음'],
    ['먼저 온 대기 주문을 취소', `${r.afterVictim.locks}건 그대로`, `그 주문만 취소(${r.victimError})`],
    ['맨 앞의 연결을 끊음', `${last.locks}건`, `나머지 ${r.sold}건 성공`]]);
  assert.equal(r.afterCancel.heads[0].pid, r.seen[0].heads[0].pid);
  assert.deepEqual(r.afterCancel.pool, r.seen[0].pool);
});

test('맨 앞이 일하는 중이면 취소로 풀리고, 트랜잭션은 실패한 채 남는다', async () => {
  const r = await scene('busyHead');
  assert.deepEqual([r.seen[0].heads[0].state, r.code, r.state, r.errors, r.sold], ['active', '57014', 'idle in transaction (aborted)', [], 10]);
});

test('테이블 락의 줄: 직접 막은 것은 ALTER이고, 취소하면 통계 조회가 열린 채 풀린다', async () => {
  const r = await scene('tableQueue');
  assert.deepEqual(r.direct[0].pids, [r.pids.deploy]);
  assert.equal(r.seen[0].heads[0].pid, r.pids.analyst);
  assert.deepEqual([r.alter, r.errors, r.after.pool.waiting, r.after.locks], ['57014', [], 0, 0]);
  assert.equal(r.hidden, 0, '권한이 없으면 0줄이다');
  const alter = r.line.find((x) => x.query.startsWith('ALTER'));
  assert.deepEqual([alter.pid, alter.by], [r.pids.deploy, [r.pids.analyst]]);
  assert.ok(r.line.filter((x) => x !== alter).every((x) => x.by.join() === String(alter.pid)), '주문 조회의 by에 함께 나오는 번호가 ALTER다');
  const tenth = JSON.parse(readFileSync(new URL('../../content/transactions/10-table-locks.json', import.meta.url), 'utf8'));
  assert.equal(codeOf(LINE), tenth.sections.flatMap((x) => x.blocks).find((x) => x.code?.title === LINE).code.source, '10장의 쿼리와 같다');
  says('멈춘 DB에서 실행하니 **0줄**이 나왔습니다');
});

test('스스로 멈춘 풀은 세션 하나를 끊으면 그 한 건만 실패한다', async () => {
  const r = await scene('nested');
  assert.deepEqual([r.terminated, r.errors.length, r.after.pool.waiting], [true, 1, 0]);
  says('끊긴 한 건은 오류로 끝나고 나머지 네 건은 성공했습니다');
});

test('앱의 계정은 앱의 세션을 모두 보지만, 남의 세션은 상태가 비어 나온다', async () => {
  const { ownView: { heads, sessions }, pids } = await scene('tableQueue');
  assert.equal(sessions.length, 5);
  assert.ok(sessions.every((x) => x.state === 'active' && x.waits_on === 'Lock'));
  assert.deepEqual(heads.map((h) => [h.pid, h.state]), [[pids.deploy, null]], '기다리는 ALTER에서 끊긴다');
});

test('원고의 표: 준비가 없을 때 다섯 원인이 갈리는 데까지', async () => {
  const causes = { tableQueue: '테이블 락(10장)', hotRow: '한 행에 몰림(9장)', leakedFull: '닫지 않음(11장)', external: '결제 대기(13장)', nested: '연결을 둘씩(14장)' };
  const table = [];
  for (const [name, cause] of Object.entries(causes)) {
    const { seen: views, byName, addresses } = await scene('unprepared', name);
    assert.deepEqual([views[0].sessions.length, byName, addresses.length], [5, 0, 1], '계정으로는 5줄, 이름으로는 0줄');
    assert.ok(views[0].sessions.every((x) => x.state !== 'idle'), 'idle이 하나도 없다');
    const cells = [false, true].map((accessLog) => diagnoseUnprepared(views, { accessLog }));
    assert.ok(cells.every((x) => x === cause || x === null), `${name}: 틀린 원인을 대지 않는다`);
    table.push([cause, ...cells.map((x) => (x ? '갈림' : '안 갈림'))]);
  }
  assert.deepEqual(rowsOf('준비가 없을 때 다섯 원인은 어디까지 갈릴까?'), table);
  assert.equal(diagnoseUnprepared((await scene('unprepared', 'leakedLock')).seen, { accessLog: true }), '닫지 않음(11장)');
  assert.equal(diagnoseUnprepared((await scene('unprepared', 'externalSameProduct')).seen, { accessLog: true }), null);
  assert.equal(diagnoseUnprepared((await scene('unprepared', 'notReleased')).seen, { accessLog: true }), null);
  assert.ok((await scene('unprepared', 'notReleased')).seen[0].sessions.every((x) => x.state === 'idle'));
});

test('겹쳐 온 다른 요청과 다른 주문도 같은 시각을 품는다', async () => {
  assert.deepEqual((await scene('overlapped')).covering, ['/orders', '/products']);
  says('겹친 주문이 여럿이면 단정하지 않습니다');
});

test('한 트랜잭션 안에서 두 번 보면 움직인 세션도 그대로 보인다', async () => {
  const [open, idle] = ['idle in transaction', 'idle'];
  assert.deepEqual(await scene('frozenView'), { inside: [open, open], apart: [open, idle] });
});

test('줄이 여럿이면 순위가 바뀌어도 그대로인 맨 앞을 찾고, 연결이 같아도 트랜잭션이 다르면 다른 줄로 본다', () => {
  const head = (pid, at) => ({ pid, xact_start: at, locks: 'transactionid', state: 'active', stage: null });
  const view = (...heads) => ({ pool: { waiting: 1 }, locks: 1, sessions: [], heads });
  const cause = (first, later) => diagnose([view(...first), view(...later)]);
  assert.equal(cause([head(1, 'a'), head(2, 'b')], [head(2, 'b'), head(1, 'a')]), '큰 배치(9장)');
  assert.equal(cause([head(1, 'a')], [head(1, 'c')]), '한 행에 몰림(9장)');
  assert.equal(cause([head(1, 'a')], []), '정상(줄이 풀림)');
});

test('SET LOCAL로 붙인 이름도 커밋하면 돌아간다', async () => {
  assert.deepEqual(await scene('localName'), { inside: 'order-1 r7', after: 'order-1' });
  says("`SET LOCAL application_name = 'order-1 r7'`");
});

test('세션이 없는 트랜잭션이 막으면 맨 앞의 pid는 0이다', async () => {
  const { head, found, waited, after: left } = await scene('prepared');
  assert.deepEqual([head.pid, head.state, Number(head.blocked), found, waited, left], [0, null, 1, ['transfer-1'], true, 0]);
});

test('원고의 표: 어떤 기다림이 로그와 pg_stat_lock에 남는지', { skip: NO_STAT_LOCK }, async () => {
  const lines = () => log().split('still waiting for').length - 1;
  const from = lines();
  const r = await scene('lockStats');
  assert.equal(r.logs, 'on');
  assert.equal(lines() - from, 2, '1초를 넘긴 두 번만 로그에 남는다');
  assert.deepEqual([r.short.code, r.long.code, r.timedOut.code], [null, null, '55P03']);
  const count = (n) => (n ? `${n} 늘어남` : '없음');
  assert.deepEqual(rowsOf('어떤 기다림이 어디에 남을까?'), [
    ['0.3초 기다린 뒤 얻음', '없음', count(r.short.after)], ['1.5초 넘게 기다린 뒤 얻음', '있음', count(r.long.after)],
    ['1초 넘게 기다리는 중', '있음', count(r.long.during)], ['lock_timeout 1.5초로 끝남', '있음', count(r.timedOut.after)]]);
});

test('원고의 오류 코드는 모두 실험에서 나온 것이다', () => {
  assert.deepEqual([...new Set(text.match(/(?<![\w-])(?:55P\d{2}|25\w{3}|57\d{3}|4\d{4}|23\d{3}|40P01)(?!\w)/g))], ['57014']);
  assert.equal(chapter.number, 16);
});
