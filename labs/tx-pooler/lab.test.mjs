// 이미지는 `docker build -t node-pg-tx-pooler:19.0 labs/tx-pooler`로 먼저 만든다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { bookText, cardOf, codeOf, experimentRows, factOf, figureOf, poolerConfig } from './book.mjs';
import { startAll } from './pooler.mjs';

let lab;
const scene = (name) => lab.run('tx-pooler/scenes.mjs', name);
const inBook = (...sentences) => sentences.forEach((sentence) => assert.ok(bookText.includes(sentence), `원고에 없는 문장: ${sentence}`));
const cellText = (cell) => cell.text ?? cell;
const LIMITED = { limit: '1s', query: '57014' };
const FREE = { limit: '0', query: '끝남' };
const seconds = (limit) => limit.replace(/s$/, '초');
const toCells = ({ limit, query }) => [limit, query];

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-pooler', image: process.env.LAB_IMAGE ?? 'node-pg-tx-pooler:19.0' });
  lab.sqlFile('tx-pooler/schema.sql');
  lab.sql('CREATE DATABASE shop');
  startAll(lab, poolerConfig());
});
after(() => lab?.stop());

test('앱의 연결 20개가 DB 연결 2개를 나눠 쓰고, 트랜잭션마다 연결이 바뀔 수 있다', async () => {
  assert.deepEqual(await scene('share'), { clients: 20, finished: 20, servers: 2 });
  assert.deepEqual(await scene('moves'), { same: true, moved: true });
  inBook('앱의 연결 20개가 DB 연결 2개를 나눠 쓰게 했더니 트랜잭션 20개가 모두 끝났습니다');
});

test('세션 단위면 앞 앱이 끊을 때까지 기다리고 설정은 지워진다', async () => {
  assert.deepEqual(await scene('sessionMode'), { waiting: true, limit: '0' });
});

test('원고의 첫 실험 표: SET은 남에게 새고 건 쪽은 잃는다', async () => {
  const one = await scene('leakOne');
  const two = await scene('leakTwo');
  assert.deepEqual([one.before, one.other, one.later, two.b, two.a], [FREE, LIMITED, LIMITED, '1s', FREE]);
  const [head, ...rows] = experimentRows(0);
  assert.deepEqual(head, ['누가', 'statement_timeout', '1.5초 조회']);
  assert.deepEqual(rows, [
    ['B, A가 설정하기 전', ...toCells(one.before)], ['B, A가 설정한 뒤', ...toCells(one.other)],
    ['C, A가 떠난 뒤 새로 붙음', ...toCells(one.later)], ['A, 다른 DB 연결을 받음', ...toCells(two.a)],
  ]);
  inBook(`설정하지 않은 B와 C가 ${seconds(one.other.limit)}에 취소됐고, 설정한 A는 제한 없이 끝까지 돌았습니다`);
});

test('BEGIN 안의 SET도 커밋하면 남고, 초기화를 켜면 건 쪽도 잃는다', async () => {
  assert.deepEqual(await scene('inside'), { COMMIT: '1s', ROLLBACK: '0' });
  inBook('`BEGIN` 안에서 `SET`을 해도 커밋하면 역시 남습니다', '롤백하면 그 트랜잭션에서 실행한 `SET`도 취소됩니다');
  const { one, reset } = await scene('reset');
  const { columns, rows } = cardOf('돌려받을 때 지우면 되지 않나').figure.diagram;
  assert.deepEqual(columns, ['A의 다음 문장', 'B의 문장']);
  assert.deepEqual(rows.map(({ label, cells }) => [label, ...cells.map(cellText)]), [['기본값', ...one], ['초기화를 켬', ...reset]]);
  assert.deepEqual([one, reset], [['1s', '1s'], ['0', '0']]);
});

test('차례로 물으면 같은 DB 연결만 보이고, 동시에 열면 새는 연결이 드러난다', async () => {
  const { inTurn, idle, together } = await scene('lookAll');
  assert.deepEqual([inTurn, together], [{ connections: 1, leaked: 0 }, { connections: 5, leaked: 1 }]);
  assert.equal(idle, together.connections);
  inBook(`DB 연결 ${together.connections}개 가운데 하나에 \`SET\`을 남기고 차례로 물었더니 모두 같은 연결이었고 \`session\`은 나오지 않았습니다`,
    `트랜잭션 ${together.connections}개를 **동시에 열고** 묻자 바로 드러났습니다`, '쉬는 DB 연결의 수는 `SHOW POOLS`의 `sv_idle`입니다');
});

test('SET LOCAL과 set_config(…, true)는 트랜잭션이 끝나면 되돌아간다', async () => {
  const result = await scene('local');
  assert.deepEqual(Object.keys(result), ['SET LOCAL COMMIT', 'SET LOCAL ROLLBACK', 'set_config COMMIT', 'set_config ROLLBACK']);
  for (const { inside, after: later } of Object.values(result)) assert.deepEqual([inside, later], ['1s', '0']);
  assert.deepEqual(await scene('tracked'), { a: 'Asia/Seoul', kept: true });
});

test('원고의 둘째 실험 표: 제한을 거는 방법마다의 결과', async () => {
  const start = await scene('startup');
  const role = await scene('role');
  const message = 'unsupported startup parameter: statement_timeout';
  assert.equal(start.none.code, '08P01');
  assert.ok(start.none.message.includes(message));
  inBook(message);
  for (const { code } of Object.values(start.others)) assert.equal(code, '08P01');
  assert.deepEqual(start.ignoredOptions, FREE);
  assert.deepEqual([role.start, role.stale.map(({ limit }) => limit), role.app, role.separate], ['0', ['0', '0'], '0', true]);
  assert.deepEqual(role.ignored, LIMITED);
  const [head, ...rows] = experimentRows(1);
  assert.deepEqual(head, ['방법', '연결', '적용된 제한', '1.5초 조회']);
  assert.deepEqual(rows, [
    ['연결 설정, DB에 직접', '됨', ...toCells(start.direct)], ['연결 설정, 중계를 거침', start.none.code, '-', '-'],
    ['연결 설정, 무시하게 둠', '됨', ...toCells(start.ignore)],
    ['역할에 걸고 바로', '됨', ...toCells(role.stale[1])], ['역할에 걸고 새로 만든 뒤', '됨', ...toCells(role.reconnected)],
  ]);
  inBook(`역할에 ${seconds(role.reconnected.limit)}를 걸어 두고 앱에서 3초를 보냈더니 ${seconds(role.ignored.limit)}가 적용됐습니다`);
  const places = Object.fromEntries(figureOf('시간 제한을 어디에 둘까?').rows.map(({ label, cells }) => [label, cellText(cells[0])]));
  assert.deepEqual(places, { SET: '남에게 새고 나는 잃음', 'ignore_ startup_ parameters': '조용히 무시됨', 'track_extra_ parameters': '다른 앱의 값이 적용될 수 있음', 'ALTER ROLE': '새 DB 연결에 적용됨', 'SET LOCAL': '그 트랜잭션에만' });
});

test('track_extra_parameters는 두 앱이 섞이면 1초를 보낸 쪽에 2초가 적용된다', async () => {
  const { alone, rounds } = await scene('track');
  assert.deepEqual(alone, LIMITED);
  assert.ok(rounds.some(([one]) => one === '2s'), JSON.stringify(rounds));
  inBook('1초를 보낸 쪽에 2초가 적용됐습니다');
});

test('DB 연결은 역할마다 따로 생기고 max_db_connections가 합을 묶는다', async () => {
  const { two, capped } = await scene('roles');
  assert.deepEqual(two, { shop_app: 2, shop_batch: 2 });
  const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0);
  assert.deepEqual([total(capped), Math.max(...Object.values(capped))], [3, 2]);
  inBook(`풀 크기를 2로 두고 두 역할로 세 건씩 보냈더니 DB 연결이 ${two.shop_app}개씩, 모두 ${total(two)}개 생겼습니다`, `${total(capped)}으로 두자 합이 ${total(capped)}개를 넘지 않았습니다`);
  const size = Number(factOf('DB에 붙는 연결').match(/\d+/)[0]);
  const [one, split] = figureOf('역할을 나누면 DB의 연결은 몇 개가 될까?').states.map(({ nodes }) => nodes.d.sub);
  assert.deepEqual([one, split], [`최대 ${size}개`, `최대 ${size * 2}개`]);
});

test('앱의 풀도 DB의 락도 0인데 중계에서 기다린다', async () => {
  const { app, pooler, db } = await scene('waiting');
  assert.deepEqual([app, pooler, db], [0, { active: 2, waiting: 3 }, { lock: 0, open: 2 }]);
  inBook('앱의 풀을 5개, 중계의 DB 연결을 2개로 두고 `BEGIN`을 다섯 건 보냈습니다. DB에서 열린 트랜잭션은 둘뿐이고', '세 건이 중계에서 기다렸습니다');
});

test('원고의 비교표에서 PgBouncer 열: 세션에 남는 기능', async () => {
  const cells = Object.fromEntries(figureOf('무엇이 새고, 무엇이 연결을 묶을까?').rows.map(({ label, cells: [pgbouncer] }) => [label, cellText(pgbouncer)]));
  const { both, unlocked, inTransaction } = await scene('advisory');
  assert.deepEqual([both, unlocked, inTransaction], [[true, true], false, [true, false, true]]);
  assert.deepEqual([cells['세션 단위 advisory lock'], cells['트랜잭션 단위 advisory lock']], ['안 됨', '됨']);
  inBook('DB 연결이 하나일 때 **둘 다 얻었습니다**');
  const { direct, pooled } = await scene('listen');
  assert.deepEqual([direct, pooled, cells.LISTEN], [1, 0, '안 됨']);
  const prepared = await scene('prepared');
  assert.deepEqual(prepared, { first: 2, protocol: 3, sql: '26000', temp: '42P01' });
  inBook(`다른 연결을 받자 \`${prepared.sql}\` 오류가 났습니다`);
  assert.deepEqual([cells['드라이버가 만든 준비된 문장'], cells['SQL로 쓴 PREPARE'], cells['커밋 뒤에도 남는 임시 테이블']], ['됨', '안 됨', '안 됨']);
  assert.deepEqual([cells['트랜잭션 안의 SET LOCAL'], cells['set_config( 이름, 값, true)'], cells.SET], ['됨', '됨', '안 됨(TimeZone 등은 예외)']);
});

test('원고의 SQL이 제한의 출처를 가려낸다', async () => {
  const found = await scene('source');
  assert.deepEqual(found, { none: ['0', 'default'], role: ['1000', 'user'], direct: ['1000', 'client'], leaked: ['1000', 'session'] });
  inBook(`\`source\`가 \`${found.role[1]}\`면 역할에 건 값이고, \`${found.leaked[1]}\`이면 누군가 \`SET\`으로 바꾼 값입니다`);
});

test('원고의 설정, 역할의 제한, SET LOCAL, 거절되는 연결 설정', async () => {
  const { config, limits, pools, stopped, inside, after: later, error } = await scene('book');
  assert.deepEqual(config, { mode: 'transaction', size: '20', clients: '500', databaseLimit: '0', wait: '120', prepared: '200' });
  assert.deepEqual([limits, pools, inside, later], [{ shop_app: '3s', shop_batch: '5s' }, [true, true], '30s', '3s']);
  inBook(`\`query_wait_timeout\`(기본 ${config.wait}초)`, `(\`max_prepared_statements\`, 기본 ${config.prepared})`,
    `웹 역할은 ${seconds(limits.shop_app)}, 배치 역할은 ${seconds(limits.shop_batch)}이고 통계만 \`SET LOCAL\`로 ${seconds(inside)}입니다`,
    `${seconds(limits.shop_batch)}를 넘긴 배치의 문장은 제때 \`${stopped}\`로 끝났습니다`);
  assert.equal(error.code, '08P01');
  assert.ok(codeOf('중계를 거치면 거절되는 설정').includes('statement_timeout'));
});

test('트랜잭션의 격리 수준은 중계를 거쳐도 그대로다', async () => {
  assert.deepEqual(await scene('typeorm'), { level: 'repeatable read' });
});
