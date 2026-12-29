// 사용: node --test orm.test.mjs : 마이그레이션 도구의 묶음을 다시 확인한다. LAB_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';

const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/10-table-locks.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((x) => x.blocks);
const text = JSON.stringify(chapter);
const says = (sentence) => assert.ok(text.includes(sentence), `원고에 없는 문장: ${sentence}`);
const source = (title) => blocks.find((x) => x.code?.title.startsWith(title)).code.source;
const file = readFileSync(new URL('./orm-code.mjs', import.meta.url), 'utf8');
let lab;
const scene = (...args) => lab.run('tx-table-locks/orm-scenes.mjs', ...args);

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-table-locks' });
  lab.sqlFile('pg-common/schema.sql');
  lab.sqlFile('pg-common/load.sql', { product_rows: 2000, order_rows: 1000, promotion_rows: 100 });
});
after(() => lab?.stop());

test('원고의 코드는 실습 파일과 같다', () => {
  const [migration, script] = file.split('\n').slice(1).join('\n').split('// 배포 스크립트\n');
  const [up] = migration.split('\n\n  async down');
  assert.equal(source('마이그레이션 파일에'), `${up}\n  // down()에도 같은 한도를 둔다\n}`);
  assert.equal(source('마이그레이션을 다시'), script.trim());
});

test('원고의 표: 트랜잭션 묶음과 클래스 설정의 네 조합', async () => {
  const found = await scene('combos');
  const label = { 25001: '25001', ForbiddenTransactionModeOverrideError: '전체 거절' };
  const rows = blocks.find((x) => JSON.stringify(x).includes('인덱스 파일은 어떤 설정에서')).card.figure.diagram.rows;
  assert.deepEqual(rows.map((r) => [r.label.replace('(기본)', ''), ...r.cells.map((c) => c.text ?? c)]),
    found.map((r) => [r.mode, r.own === false ? 'transaction = false' : '없음', r.error ? label[r.error] : '실행됨']));
  assert.deepEqual(found.map((r) => r.applied.length), [0, 0, 1, 2], 'each는 앞 파일이 남는다');
  assert.deepEqual(found.map((r) => r.valid), [null, null, null, true]);
});

for (const mode of ['all', 'each']) test(`${mode}: 두 번 포기하고, 앞이 커밋한 뒤 세 번째에 적용된다`, async () => {
  const r = await scene('retry', mode);
  assert.deepEqual([r.tries, r.naps, r.reads], [3, [10_000, 20_000], [true, true]]);
  assert.deepEqual(r.during, [[0, 0], [0, 0]], '실패한 실행은 컬럼도 기록도 남기지 않는다');
  assert.deepEqual([r.failed, r.left, r.column, r.applied], [['55P03', '55P03'], '0', 1, ['AddGiftMessage1766900000000']]);
  assert.equal(r.again, 1, '이미 적용한 파일은 건너뛴다');
  assert.equal(r.afterDown, 0);
  says('실패한 마이그레이션은 롤백되고 실행 기록도 남지 않습니다');
});

test('트랜잭션 밖의 파일에서는 SET LOCAL이 듣지 않는다', async () => {
  assert.deepEqual(await scene('outside'), { lock_timeout: '0' });
  says('`transaction = false`인 파일에서는 `SET LOCAL`이 듣지 않습니다');
});

test('55P03이 아닌 오류는 바로 올린다', async () => {
  assert.deepEqual(await scene('otherError'), { code: '42701', naps: 0 });
});
