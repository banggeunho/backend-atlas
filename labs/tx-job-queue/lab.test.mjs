// 원고의 코드와 표를 읽어 그대로 실행하고 견준다. LAB_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { blocks, codeOf, experimentTable, figureOf, text } from './book.mjs';

let lab;
const scene = (name) => lab.run('tx-job-queue/scenes.mjs', name);
const KILLED = 137;

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-job-queue' });
  lab.sqlFile('pg-common/schema.sql', { tables: 'orders' });
  lab.sql(codeOf('작업 테이블'));
  lab.sql('CREATE TABLE customer_point (customer_id bigint PRIMARY KEY, amount integer NOT NULL); INSERT INTO customer_point VALUES (42, 0)');
  lab.sql('CREATE DATABASE queue');
  lab.inDb('psql', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'queue', '-c', 'CREATE TABLE task (order_id bigint)');
});
after(() => {
  if (!lab) return;
  console.log('데이터 디렉터리(MiB)', lab.dataMiB());
  lab.stop();
});

const countTask = (id) => lab.inDb('psql', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'queue', '-XqAt', '-c', `SELECT count(*) FROM task WHERE order_id = ${id}`).trim();
const crash = async (method, stopAt, id) => {
  const { code, err } = await lab.start('tx-job-queue/crash.mjs', [method, stopAt, id]);
  assert.equal(code, stopAt === '없음' ? 0 : KILLED, err);
  const orders = lab.sql(`SELECT count(*) FROM orders WHERE id = ${id}`);
  const jobs = method === 'together' ? lab.sql(`SELECT count(*) FROM job WHERE order_id = ${id}`) : countTask(id);
  return [orders, jobs];
};

test('강제 종료: 따로 넣으면 한쪽만 남고, 함께 커밋하면 둘 다 있거나 없다', async () => {
  const METHODS = { '커밋 뒤에 넣기': 'after', '커밋 전에 넣기': 'before', '함께 커밋': 'together' };
  let id = 910000;
  const [header, ...rows] = experimentTable(0);
  assert.deepEqual(header, ['방법', '종료한 때', '주문', '작업']);
  assert.deepEqual(rows.map(([method, stopAt]) => `${method}/${stopAt}`), ['커밋 뒤에 넣기/커밋 뒤', '커밋 전에 넣기/커밋 전', '함께 커밋/커밋 전', '함께 커밋/커밋 뒤']);
  for (const [method, stopAt, ...expected] of rows) assert.deepEqual(await crash(METHODS[method], stopAt, id += 1), expected, method);
  for (const method of Object.values(METHODS)) assert.deepEqual(await crash(method, '없음', id += 1), ['1', '1'], `종료하지 않으면 둘 다 남는다: ${method}`);
});

test('FOR UPDATE: 한 워커만 쥐고, 커밋할 때마다 나머지가 다음 작업에서 다시 기다린다', async () => {
  const steps = await scene('forUpdate');
  assert.deepEqual(steps.map((s) => s.got[0]), [1, 2, 3, 4]);
  assert.deepEqual(steps.map((s) => s.waiting), [3, 2, 1, 0]);
});

test('SKIP LOCKED: 넷이 기다리지 않고 하나씩 받는다', async () => {
  assert.deepEqual(await scene('skipLocked'), [1, 2, 3, 4].map((id) => ({ got: [id], waiting: 0 })));
});

test('하위 쿼리에 락이 없으면 셋은 0줄, 상태도 보지 않으면 넷이 같은 작업을 받는다', async () => {
  const got = (await scene('noLock')).map((s) => s.got);
  assert.deepEqual(got, [[1], [], [], []]);
  const COUNT = { 3: '셋' };
  assert.ok(text.includes(`겹친 ${COUNT[got.filter((ids) => !ids.length).length]}은 작업이 남아 있는데도 0줄`));
  assert.deepEqual((await scene('noCheck')).map((s) => s.got), [[1], [1], [1], [1]]);
});

test('원고의 두 문장은 계획을 바꿔도 정한 수만 잠그고, IN은 100개를 모두 잠근다', async () => {
  const shapes = await scene('shapes');
  assert.deepEqual(shapes.one, [[1, 1], [1, 1]]);
  assert.deepEqual(shapes.many, [[10, 10], [10, 10]]);
  assert.deepEqual(shapes.array, [[10, 10], [10, 10]]);
  assert.deepEqual(shapes.inList, [[1, 1], [100, 100]]);
  assert.ok(text.includes(`\`LIMIT 1\`인데도 대기 작업 ${shapes.inList[1][1]}개가 모두 바뀌고 잠겼습니다`));
  const NAMES = { hashjoin: '해시 조인', mergejoin: '병합 조인', hashagg: '해시 집계', sort: '정렬', material: '구체화', memoize: '메모이즈' };
  assert.ok(text.includes(`${shapes.off.map((name) => NAMES[name]).join(', ')}라는 여섯 방법`));
});

test('SKIP LOCKED도 테이블 락은 기다린다', async () => {
  assert.deepEqual(await scene('tableLock'), { type: 'Lock', event: 'relation', got: [1] });
});

test('워커가 죽으면 쥔 락은 풀리고, 커밋한 표시는 기한이 지나야 되찾는다', async () => {
  const { held, marked, early, late } = await scene('killed');
  assert.deepEqual([held.status, marked.status, early], ['pending', 'running', 0]);
  assert.deepEqual(late.map((row) => row.status), ['pending']);
});

test('늦은 보고: 번호를 확인할 때만 뒤 워커의 상태가 남는다', async () => {
  const { first, second } = await scene('handOver');
  assert.deepEqual([first.attempt, second.attempt], [1, 2]);
  const [done, retry] = [await scene('lateDone'), await scene('lateRetry')];
  const statusOf = ([, job]) => job.status;
  assert.deepEqual(experimentTable(1), [
    ['워커 1의 늦은 보고', '워커 2', 'id만 확인', '번호도 확인'],
    ['완료', '처리 중', statusOf(done.unchecked), statusOf(done.checked)],
    ['실패, 다시 대기로', '완료함', statusOf(retry.unchecked), statusOf(retry.checked)]]);
  const { states } = figureOf('늦게 깨어난 워커의 보고는 어떻게 될까?');
  assert.ok(states.find((s) => s.label === '번호도 확인').note.includes(`워커 1의 보고는 ${done.checked[0]}줄`));
  assert.deepEqual([done.checked[0], retry.checked[0], done.own[0], statusOf(done.own)], [0, 0, 1, 'done']);
  assert.equal(retry.again.attempt, 3, '되살아난 작업을 또 가져간다');
});

test('결과와 완료 표시를 묶어도 0줄에 롤백하지 않으면 포인트가 두 번 들어간다', async () => {
  const { missing, ignored, kept } = await scene('points');
  assert.deepEqual(missing, [false, { status: 'running', attempt: 2 }], '포인트 행이 없으면 완료로 바꾸지 않는다');
  assert.deepEqual([ignored, kept], [[200, 200], [100, 100]]);
  assert.ok(text.includes(`커밋하자 ${ignored[0]}점이 됐고, 0줄일 때 롤백하자 누가 먼저 끝내든 ${kept[0]}점`));
});

test('여러 개를 가져갈 때 기한이 없으면 되찾지 못하고, 진단에는 드러난다', async () => {
  const { bare, leased } = await scene('batch');
  assert.deepEqual(bare, { count: 10, attempts: [null], healthy: 10, expired: 10, back: 0 });
  assert.deepEqual(leased, { count: 10, attempts: [1], healthy: 0, expired: 10, back: 10 });
});

test('기한을 늘릴 때 상태도 확인하지 않으면 되찾은 작업까지 늘린다', async () => {
  assert.deepEqual(await scene('extend'), { checked: 0, numberOnly: 1 });
});

test('워커가 직접 대기로 돌려도 다섯 번째에는 실패로 끝난다', async () => {
  assert.deepEqual(await scene('ownRetry'), [[1, 'pending'], [1, 'pending'], [1, 'pending'], [1, 'pending'], [1, 'failed']]);
});

test('끝난 작업이 많으면 되찾기는 running만 담는 인덱스를 쓴다', async () => {
  assert.deepEqual(await scene('runningIndex'), { before: true, after: true });
});

test('작업 행으로 바꾸기 전의 주문은 진단에 모두 나온다', async () => {
  assert.equal(await scene('beforeMove'), 20);
});

test('다섯 번째도 멈추면 실패로 끝난다', async () => {
  assert.deepEqual(await scene('attempts'), ['pending', 'pending', 'pending', 'pending', 'failed']);
});

test('now()는 트랜잭션을 연 뒤에 지난 기한을 알아보지 못한다', async () => {
  const { open, clock, fresh } = await scene('oldNow');
  const card = blocks.find((block) => block.card?.term === '기한을 견주는 시각').card;
  assert.deepEqual(card.figure.diagram.rows.map((row) => [row.label, row.cells[0], row.cells[1].text]), [
    ['먼저 연 트랜잭션', 'now()', `${open}개`], ['먼저 연 트랜잭션', 'clock_timestamp()', `${clock}개`], ['새 트랜잭션', 'now()', `${fresh}개`]]);
});

test('NOTIFY는 커밋할 때만 나가고, 나중에 들은 워커는 받지 못한다', async () => {
  assert.deepEqual(await scene('notify'), { early: [0, 0], heard: ['워커 1:커밋'] });
});

test('진단: 빠진 주문만 나오고, 정상인 작업은 멈춘 것으로 세지 않는다', async () => {
  const { lost, none, healthy, stuck } = await scene('diagnose');
  assert.deepEqual([lost, none], [[4], []]);
  const expired = (rows) => Object.fromEntries(rows.map((row) => [row.status, Number(row.expired)]));
  assert.deepEqual(expired(healthy), { pending: 0, running: 0 });
  assert.deepEqual(expired(stuck), { pending: 0, running: 1 });
});
