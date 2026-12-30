// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/07-schema-change');
const text = (cell) => cell.text ?? cell;
const scene = (name) => lab.run('split-schema-change/scenes.mjs', name);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-split-schema' }); });
after(() => lab.stop());

test('표: 이웃한 코드끼리는 맞고, 건너뛰면 오류 없이 틀린다', async () => {
  const seen = await scene('pairs');
  const saves = (runs) => { const bad = runs.find(({ saved }) => saved !== 'ok'); return bad ? `${bad.writer}번이 실패 (${bad.saved})` : '모두 성공'; };
  const reads = (runs) => {
    if (runs.some(({ read }) => !Array.isArray(read))) return '읽지 못함';
    const stale = runs.find(({ read }) => read[0] !== 3000);
    if (!stale) { assert.ok(runs.every(({ read }) => read[1] === 5000)); return '맞음'; }
    assert.deepEqual(stale.read, [2000, null], '고친 것은 옛 값으로, 새로 넣은 것은 빈 값으로 보인다');
    return `${stale.writer}번이 고친 것이 옛 값으로 보임`;
  };
  const rows = book.experimentRows(0);
  ['1+2', '2+3', '3+4', '1+3', '2+4', '1+4'].forEach((pair, i) => assert.deepEqual(rows[i].slice(1), [saves(seen[pair]), reads(seen[pair])], pair));
});

test('그림: 타입마다 파일을 새로 쓰는지', async () => {
  const seen = await scene('rewrites');
  const rows = book.figureOf('타입을 바꾸면 테이블을 새로 쓸까?').rows.map(({ cells }) => text(cells[0]));
  assert.deepEqual(rows, [seen.longer, seen.toText, seen.digits, seen.shorter, seen.wider].map((yes) => (yes ? '네' : '아니요')));
});

test('코드: 비어 있지 않음을 나눠서 걸면 확인하는 동안 저장이 된다', async () => {
  const seen = await scene('notNull');
  assert.deepEqual(seen, { add: ['AccessExclusiveLock'], nullInsert: '23502', validate: ['ShareUpdateExclusiveLock'], notNull: true });
});

test('카드: SELECT *로 준비해 둔 조회는 컬럼을 더한 뒤 실패한다', async () => {
  assert.deepEqual(await scene('star'), { star: '0A000', named: 'ok' });
});
