import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { bookText, experimentRows, factOf, figureOf } from './book.mjs';

const MAX_CONNECTIONS = 30;
let lab;
const scene = (name) => lab.run('tx-pool-size/scenes.mjs', name);
const numberIn = (text) => Number(text.replace(/[^\d.]/g, ''));
const cellText = (cell) => cell.text ?? cell;
const rowsOf = (answers) => Object.fromEntries(figureOf(answers).rows.map(({ label, cells }) => [label, cells.map(cellText)]));
const inBook = (...sentences) => sentences.forEach((sentence) => assert.ok(bookText.includes(sentence), `원고에 없는 문장: ${sentence}`));

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-pool-size', settings: { max_connections: MAX_CONNECTIONS } });
  lab.sqlFile('pg-common/schema.sql', { tables: 'stock' });
  lab.sqlFile('tx-pool-size/schema.sql');
});
after(() => lab?.stop());

test('원고의 첫 실험 표: 풀을 늘리면 기다리는 자리가 DB로 옮겨 간다', async () => {
  const { result } = await scene('sameRow');
  const [head, ...rows] = experimentRows(0);
  assert.deepEqual(head, ['풀 크기', '행을 쥔 주문', 'DB에서 락 대기', '풀에서 대기']);
  assert.deepEqual(rows, Object.entries(result).map(([size, { open, lock, waiting }]) => [`${size}개`, `${open}건`, `${lock}건`, `${waiting}건`]));
  for (const { lock, waiting, failed } of Object.values(result)) assert.deepEqual([lock + waiting, failed], [19, 0]);
  inBook('기다리는 주문은 합쳐서 늘 19건입니다');
  const subs = figureOf('풀을 늘리면 줄은 어디로 갈까?').states.map(({ nodes: { p, l } }) => [p.sub, l.sub]);
  assert.deepEqual(subs, [2, 10].map((size) => [`${result[size].waiting}건 대기`, `${result[size].lock}건 대기`]));
});

test('서로 다른 행이면 풀 크기만큼 함께 나아간다', async () => {
  const { result } = await scene('otherRows');
  assert.deepEqual(Object.values(result).map(({ open, lock }) => [open, lock]), [[2, 0], [5, 0], [10, 0]]);
});

test('원고의 둘째 실험 표: 연결을 둘씩 쓰면 풀의 크기에서 모두 멈춘다', async () => {
  const seen = [];
  for (const [count, name] of [[4, 'nestedFour'], [5, 'nestedFive']]) {
    const { seen: { done, waiting, lock, open }, failed } = await scene(name);
    assert.equal(failed, count === 4 ? 0 : null);
    seen.push([count, done, waiting, lock, open].map((n) => `${n}건`));
  }
  const [head, ...rows] = experimentRows(1);
  assert.deepEqual(head, ['함께 온 주문', '끝난 주문', '풀에서 대기', 'DB에서 락 대기', '열어 둔 채 쉼']);
  assert.deepEqual(rows, seen);
});

test('기다리는 한도를 정하면 오류로 끝나고 연결이 돌아온다', async () => {
  const { errors, waitingAfter } = await scene('nestedTimeout');
  // 거의 동시에 멈추면 몇 건이 실패할지는 달라진다.
  const messages = [...new Set(errors.filter(Boolean))];
  assert.deepEqual([messages.length, waitingAfter], [1, 0]);
  inBook(`\`${messages[0]}\` 오류로 끝나고`);
});

test('기다리기 시작한 때가 다르면 첫 요청만 실패하고 나머지는 돌아온 연결로 끝난다', async () => {
  const { errors, waitingAfter } = await scene('nestedStaggered');
  assert.deepEqual([errors, waitingAfter], [['timeout exceeded when trying to connect', null, null, null, null], 0]);
  inBook('0.1초씩 어긋나게 하자, 첫 요청 하나만 오류로 끝나고 나머지 네 건은 돌아온 연결로 끝났습니다');
});

test('다섯 건이 와도 앞의 요청이 먼저 끝나면 멈추지 않는다', async () => {
  assert.deepEqual(await scene('nestedOneByOne'), { errors: [null, null, null, null, null] });
});

test('일반 계정은 예약분을 뺀 수까지만 연결된다', async () => {
  const { opened, codes, newServer, usable, rows } = await scene('limit');
  assert.deepEqual([opened, usable, codes.length, newServer], [27, 27, 13, '53300']);
  assert.ok(codes.every(({ code }) => code === '53300'));
  inBook(`한도를 ${MAX_CONNECTIONS}으로 낮춘 DB에 일반 계정으로 40개를 맺어 보니 ${opened}개까지 연결되고 나머지 ${codes.length}개는 모두 \`53300\``);
  assert.deepEqual(rows.map((row) => [row.application_name, row.count]), [['shop-1', '10'], ['shop-2', '10'], ['shop-3', '7'], ['admin', '1']]);
});

test('53300은 역할, 데이터베이스, 서버의 한도에서 모두 나고 메시지로 가른다', async () => {
  const { role, database, server } = await scene('limitKinds');
  for (const codes of [role, database, server]) assert.ok(codes.length > 0 && codes.every(({ code }) => code === '53300'));
  const [, own] = bookText.match(/`53300`의 메시지가 `([a-z ]+)`로 시작하면/);
  assert.deepEqual([role, database, server].map(([first]) => first.message.startsWith(own)), [true, true, false]);
});

test('관리자가 쥔 연결만큼 일반 계정의 몫이 줄어든다', async () => {
  const { opened, refused } = await scene('limitWithAdmin');
  assert.deepEqual([opened, refused], [26, 14]);
  inBook(`관리자 연결 하나를 먼저 맺어 두면 ${opened}개까지였습니다`);
});

test('권한이 없으면 다른 사용자의 연결이 조회에서 빠진다', async () => {
  assert.deepEqual(await scene('permission'), { without: ['shop_worker'], granted: ['postgres', 'shop_app', 'shop_worker'] });
});

test('원고의 TypeORM 설정과 기본값, 풀의 상태를 읽는 코드', async () => {
  const { max, connectionTimeoutMillis, defaultMax, defaultTimeout, idleTimeout, numbers } = await scene('options');
  assert.deepEqual([max, connectionTimeoutMillis, defaultMax, defaultTimeout, idleTimeout], [5, 3000, 10, null, 10_000]);
  inBook('기본으로 10초 동안 쓰지 않은 연결을 닫고');
  assert.deepEqual(numbers, { totalCount: 1, idleCount: 1, waitingCount: 0 });
});

test('배포 중의 합을 낸 계산', () => {
  const [pool, worker, limit] = [factOf('서버마다 풀'), factOf('작업 워커의 풀'), factOf('DB의 최대 연결')].map(numberIn);
  const usable = limit - 3;
  const total = (servers, size = pool) => servers * size + worker;
  const expected = { '4대, 평소': 4, '4대, 배포 중': 8, '8대, 평소': 8, '8대, 배포 중': 16 };
  assert.deepEqual(rowsOf('4대일 때는 왜 배포해도 괜찮았을까?'),
    Object.fromEntries(Object.entries(expected).map(([label, servers]) => [label, [`${servers}대`, `${total(servers)}개`]])));
  assert.deepEqual([total(8) <= usable, total(16) <= usable, total(16, 5), total(10, 8)], [true, false, 90, 90]);
  assert.equal(Math.floor((usable - worker) / 16), 5);
  assert.deepEqual(figureOf('4대일 때는 왜 배포해도 괜찮았을까?').columns, ['함께 뜬 서버', '연결의 합']);
  assert.deepEqual([usable - total(8), total(4), 40 + worker], [7, 50, 50]);
  inBook('일반 계정이 쓸 수 있는 수는 97개', '80 + 10으로 90개', '8개까지 둘 수 있습니다', '16 × 1 × 10 + 10으로 170개', '한도 안에 드는 **5개**',
    '7개만 더 받고', '80개와 워커의 10개를 합쳐 90개까지', '40개와 워커의 10개를 합쳐 50개까지', '97개까지 7개가 남습니다', '**90을 넘으면** 실패');
});

test('평균으로 쓰는 연결의 계산', () => {
  const seconds = { '5ms': 0.005, '20ms': 0.02, '100ms': 0.1, '3초': 3 };
  assert.deepEqual(rowsOf('요청은 그대로인데 연결이 더 필요한 까닭은?'),
    Object.fromEntries(Object.entries(seconds).map(([label, held]) => [label, [`${Math.round(200 * held)}개`]])));
  assert.deepEqual([800 * 0.02, (800 * 0.02) / 8, 60 * 2, 20 * 2 * 2], [16, 2, 120, 80]);
  inBook('코어가 8개이고 데이터가 모두 메모리에', `"${8 * 2 + 0}개"`);
  inBook('초당 200건일 때 식으로 구한 값', '200 × 0.02로 평균 4개', '80개와 직접 붙는 1개를 더해 81개입니다', '초당 800건, 연결을 쥐는 시간은 평균 20ms', '모두 16개', '배포 중에 120개', '20 × 2 × 2로 80개');
});
