import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { animationMarks, answerOf, bookText, codeOf, experimentRows, figureRows } from './book.mjs';

let lab;
const scene = (name, mapping = 'decorator') => lab.run('tx-orm-sql/scenes.mjs', name, mapping);
const flat = (text) => text.replace(/\s+/g, ' ').trim();
const won = (value) => value.toLocaleString('en-US');
const inBook = (...sentences) => sentences.forEach((sentence) => assert.ok(bookText.includes(sentence), `원고에 없는 문장: ${sentence}`));
const slashed = ({ price, version }) => `${won(price)} / 버전 ${version}`;
const priceAndVersion = ({ price, version }) => [won(price), String(version)];

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-orm-sql', settings: { shared_preload_libraries: 'pg_stat_statements' } });
  lab.sqlFile('pg-common/schema.sql', { tables: 'product,stock' });
  lab.sqlFile('tx-orm-sql/schema.sql');
});
after(() => lab?.stop());

test('원고의 데코레이터 엔티티와 EntitySchema는 같은 SQL을 보내고 같은 결과를 낸다', async () => {
  for (const name of ['ways', 'alone', 'fresh', 'overlap', 'optimistic', 'lockModes', 'memory', 'savepoint', 'defaultIsolation', 'optionOnly', 'repeatable'])
    assert.deepEqual(await scene(name, 'decorator'), await scene(name, 'schema'), name);
});

test('옛 객체의 save(): 원고의 SQL대로 가격과 버전이 되돌아간다', async () => {
  const { whole } = await scene('ways');
  assert.deepEqual(priceAndVersion(whole.before), ['12,000', '2']);
  assert.deepEqual(whole.sql.map(flat), codeOf('둘째의 save()가 보낸 SQL').split('\n\n').map(flat));
  assert.deepEqual(whole.after, { name: '새 이름', price: 10_000, version: 1 });
  assert.deepEqual([whole.third, whole.last.price, whole.last.version], [1, 9_000, 2]);
});

test('원고의 첫 실험 표: 저장 방법마다 남은 값과 셋째의 결과', async () => {
  const results = await scene('ways');
  const labels = { '객체 전체 save': 'whole', '안 고치고 save': 'untouched', '이름만 save': 'partial',
    '이름+버전 save': 'partialWithVersion', '버전 넣은 update': 'update', '잠그고 견줌': 'locked' };
  const seen = Object.entries(labels)
    .map(([label, way]) => [label, ...priceAndVersion(results[way].after), results[way].third === 1 ? '통과' : '거절']);
  assert.deepEqual(experimentRows(0), [['둘째의 저장', '가격', '버전', '셋째'], ...seen]);
  const rejected = Object.entries(results).filter(([, r]) => r.error).map(([way]) => way);
  assert.deepEqual(rejected, ['update', 'locked'], '둘째에게 겹쳤다고 알리는 방법');
  assert.match(answerOf(), /가격은 지켜지고 버전은 1로/);
  // 애니메이션의 행: 처음, 첫째 뒤, 둘째 뒤, 셋째 뒤
  const start = { price: 10_000, version: 1 };
  assert.deepEqual(animationMarks('save'), [start, results.whole.before, results.whole.after, results.whole.last].map(slashed));
  assert.deepEqual(animationMarks('update'), [start, results.update.before, { ...results.update.after, version: 3 }].map(slashed));
});

test('원고의 1절 표: 상태마다 UPDATE에 들어가는 컬럼', async () => {
  const [{ whole, partial }, { renamed }] = [await scene('ways'), await scene('alone')];
  const cellsOf = (sql) => {
    const set = sql.find((text) => text.startsWith('UPDATE')).match(/SET (.*) WHERE/)[1];
    const valueOf = (column) => set.split(', ').find((part) => part.startsWith(`${column} = `))?.split(' = ')[1];
    const price = valueOf('price');
    return [valueOf('name').replaceAll("'", ''), price ? won(Number(price)) : '넣지 않음', valueOf('version').replace('version', '버전')];
  };
  for (const [state, sql] of Object.entries({ whole: whole.sql, partial: partial.sql, alone: renamed }))
    assert.deepEqual(figureRows('save()는 어떤 컬럼을 UPDATE에 넣을까?', state).map((cells) => cells.at(-1)), cellsOf(sql), state);
});

test('SET에 들어가는 컬럼과 버전', async () => {
  const { whole, untouched, partial, partialWithVersion, update } = await scene('ways');
  const updateOf = ({ sql }) => sql.find((s) => s.startsWith('UPDATE'));
  assert.equal(updateOf(partial), `UPDATE product SET name = '새 이름', version = version + 1 WHERE id = 1 RETURNING version`);
  assert.equal(updateOf(partialWithVersion), `UPDATE product SET name = '새 이름', version = 1 WHERE id = 1 RETURNING version`);
  assert.equal(updateOf(untouched), 'UPDATE product SET price = 10000, version = 1 WHERE id = 1 RETURNING version');
  assert.match(updateOf(whole), /price = 10000, version = 1/);
  assert.equal(flat(codeOf('셋째의 update()가 보낸 SQL')), whole.thirdSql[0]);
  inBook('`UPDATE product SET name = …, version = version + 1 WHERE id = 1 AND version = 1`');
  assert.deepEqual(update.sql, [`UPDATE product SET name = '새 이름', version = version + 1 WHERE (id = 1 AND version = 1)`]);
});

test('겹치지 않으면 바꾼 컬럼만 쓰고, 바뀐 것이 없으면 UPDATE를 보내지 않는다', async () => {
  const { changed, same, row } = await scene('alone');
  assert.equal(changed[2], 'UPDATE product SET price = 12000, version = version + 1 WHERE id = 1 RETURNING version');
  assert.ok(same.every((s) => s.startsWith('SELECT')));
  assert.equal(row.version, 2);
});

test('새 버전을 들고 다시 저장하면 두 방법 모두 통과하고, 지운 상품도 0줄이다', async () => {
  const { update, locked, deleted } = await scene('fresh');
  inBook(`가격은 ${won(update.row.price)}원, 버전은 ${update.row.version}이 됐고`);
  assert.deepEqual([update.value, update.row], [null, { name: '새 이름', price: 12_000, version: 3 }]);
  assert.equal(locked.value, null);
  assert.equal(deleted.message, '다른 화면이 고친 상품');
});

test('원고의 둘째 실험 표: 둘 다 다시 읽은 뒤에 쓸 때', async () => {
  const results = await scene('overlap');
  const labels = { other: ['가격과 이름', '둘째'], otherReversed: ['가격과 이름', '첫째'], same: ['둘 다 가격', '둘째'], sameReversed: ['둘 다 가격', '첫째'] };
  const seen = Object.entries(labels).map(([name, label]) => [...label, ...priceAndVersion(results[name].row)]);
  assert.deepEqual(experimentRows(1), [['고친 컬럼', '나중에 쓴 쪽', '가격', '버전'], ...seen]);
  for (const name of ['other', 'otherReversed']) assert.equal(results[name].row.name, '새 이름');
  for (const { sql } of Object.values(results)) assert.deepEqual(sql.slice(0, 2).map((s) => s.slice(0, 6)), ['SELECT', 'SELECT']);
});

test('optimistic 락은 읽을 때만 견준다', async () => {
  const { after: left, sql, stale } = await scene('optimistic');
  assert.deepEqual(left, { name: '새 이름', price: 10_000, version: 1 });
  inBook('이어지는 `save()`는 앞에서처럼 가격과 버전을 되돌립니다');
  assert.match(sql.at(-1), /version = 1 WHERE id = 1/);
  assert.equal(stale.value.type, 'OptimisticLockVersionMismatchError');
  assert.ok(stale.sql.length === 1 && !/WHERE.*version/.test(stale.sql[0]));
});

test('버전을 견주는 두 방법은 동시에 저장해도 하나만 통과시킨다', async () => {
  for (const name of ['lockedTogether', 'updatedTogether']) {
    const { errors, row } = await scene(name);
    assert.deepEqual(errors.toSorted(), [null, '다른 화면이 고친 상품'], name);
    assert.equal(row.version, 2, name);
  }
});

test('옵션만 고친 저장: update()로 저장하면 둘째를 거절하고, save(now)면 놓친다', async () => {
  const { update, save } = await scene('optionOnly');
  assert.deepEqual([update.first, update.second, update.option, update.row.version], [null, '다른 화면이 고친 상품', '첫째 옵션', 2]);
  assert.deepEqual([save.first, save.second, save.option, save.row.version], [null, null, '둘째 옵션', 1]);
});

test('버전을 올리지 않는 SQL은 두 방법 모두 알아채지 못한다', async () => {
  const results = await scene('rawSql');
  assert.deepEqual(Object.fromEntries(Object.entries(results).map(([name, { error, row }]) => [name, [error, row.price, row.version]])), {
    '그대로 update': [null, 12_000, 2], '그대로 locked': [null, 10_000, 2],
    '올림 update': ['다른 화면이 고친 상품', 12_000, 2], '올림 locked': ['다른 화면이 고친 상품', 12_000, 2] });
});

test('REPEATABLE READ에서도 옛 화면의 save()는 오류 없이 되돌린다', async () => {
  assert.deepEqual(await scene('repeatable'), { error: null, row: { name: '새 이름', price: 10_000, version: 1 } });
});

test('null은 건너뛰지 않고 NULL로 쓴다', async () => {
  const { error, sql } = await scene('nullValue');
  assert.equal(error.code, '23502');
  assert.ok(sql.some((s) => s.startsWith('UPDATE product SET name = NULL')));
});

test('식별자 없이 update()를 부르면 오류이고, 기다린 REPEATABLE READ는 40001이다', async () => {
  const { error, row } = await scene('updateWithoutId');
  assert.ok(error, '기본 설정에서는 undefined 조건을 받지 않는다');
  assert.equal(row.version, 1);
  assert.deepEqual(await scene('waitedRepeatable'), { update: '40001', locked: '40001' });
});

test('진단은 다른 테이블과 다른 DB를 섞지 않고, 숫자를 직접 적은 SQL도 보인다', async () => {
  assert.deepEqual(await scene('diagnosisMixed'), { otherTable: 0, otherDatabase: 0, handWritten: 1 });
});

test('원고의 락 모드 표', async () => {
  const { results, outside } = await scene('lockModes');
  const inBook = figureRows('TypeORM의 락 모드는 어떤 SQL이 될까?').slice(0, -1)
    .map(([sql, mode]) => [mode.replace('+', 'pessimistic_write'), sql.replace('…', 'FOR UPDATE')]);
  assert.deepEqual(Object.fromEntries(inBook), results);
  assert.equal(outside.type, 'PessimisticLockTransactionRequiredError');
});

test('FOR UPDATE는 외래 키로 가리키는 INSERT를 막고, FOR NO KEY UPDATE는 막지 않는다', async () => {
  const { write, noKey } = await scene('foreignKey');
  assert.deepEqual([write.code, noKey.ok], ['55P03', true]);
});

test('원고의 조건부 UPDATE는 한 개만 팔고 버전도 올린다', async () => {
  const { enough, soldOut, stock } = await scene('stock');
  assert.deepEqual([enough.value, soldOut.value.message, stock], [null, '품절', { quantity: 0, version: 2 }]);
  assert.match(enough.sql[0], /quantity = quantity - 1, version = version \+ 1/);
});

test('안쪽에 준 격리 수준은 적용되지 않고, 맨 바깥에 주면 적용된다', async () => {
  const { seen, inner, outer } = await scene('isolation');
  const inBook = codeOf('보낸 SQL (check는 격리 수준을 조회)').split('\n');
  assert.deepEqual(inner, inBook.filter((line) => !line.startsWith('  →')));
  assert.equal(`  → ${seen.inner}`, inBook.find((line) => line.startsWith('  →')));
  assert.deepEqual([seen.outer, outer[1]], ['repeatable read', 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ']);
});

test('콜백 안의 dataSource.transaction()은 다른 연결에서 따로 커밋된다', async () => {
  const { same, level, row } = await scene('separate');
  assert.deepEqual([same, level, row.price], [false, 'repeatable read', 9_000]);
  inBook(`"sub":"${level}"`);
});

test('안쪽만 실패하면 SAVEPOINT까지만 되돌아간다', async () => {
  const { sql, row } = await scene('savepoint');
  assert.deepEqual(row, { name: '옛 이름', price: 9_000, version: 2 });
  assert.ok(sql.includes('ROLLBACK TO SAVEPOINT typeorm_1'));
});

test('데이터 소스의 격리 수준은 save()가 스스로 연 트랜잭션에도 적용된다', async () => {
  const { sql } = await scene('defaultIsolation');
  assert.deepEqual(sql.slice(1, 3), ['START TRANSACTION', 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ']);
});

test('롤백한 객체를 다시 저장하면 남이 고친 이름이 되돌아간다', async () => {
  const { object, afterRollback, beforeRetry, last } = await scene('memory');
  assert.deepEqual([object.price, object.version], [9_000, 2]);
  inBook(`행은 버전 ${afterRollback.version}로 돌아가지만 객체에는 ${won(object.price)}과 버전 ${object.version}가 남습니다`);
  assert.deepEqual([afterRollback.price, afterRollback.version], [10_000, 1]);
  assert.deepEqual([beforeRetry.name, beforeRetry.version], ['남이 고친 이름', 2]);
  assert.deepEqual(last, { name: '옛 이름', price: 9_000, version: 3 });
});

test('원고의 진단은 옛 버전을 쓴 저장만 찾는다', async () => {
  const { healthy, stale, retried } = await scene('diagnosis');
  assert.equal(retried.length, 1, '롤백한 객체를 다시 저장해도 나온다');
  assert.deepEqual(healthy, []);
  assert.deepEqual(stale.map(({ calls }) => calls), [1]);
  assert.match(stale[0].query, /"version" = \$\d+ WHERE "id"/);
});

test('원고의 버전은 실제로 설치한 버전이다', () => {
  const { packages } = JSON.parse(readFileSync(new URL('../tx-common/package-lock.json', import.meta.url), 'utf8'));
  assert.ok(bookText.includes(`TypeORM ${packages['node_modules/typeorm'].version}를 썼습니다`));
});
