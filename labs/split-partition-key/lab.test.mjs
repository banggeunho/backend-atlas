// 원고의 코드와 표를 그대로 실행해 견준다. 시간은 재지 않고 조각, 블록, 락의 수를 본다.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/03-partition-key');
const text = (cell) => cell.text ?? cell;
const count = (cell, unit) => Number(cell.match(new RegExp(`([\\d,]+)${unit}`))?.[1].replace(',', '') ?? 1);
const scene = (name) => lab.run('split-partition-key/scenes.mjs', name);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-split-key' }); });
beforeEach(() => lab.sql('DROP SCHEMA public CASCADE; CREATE SCHEMA public'));
after(() => lab.stop());

test('표: 달을 모르는 조회는 모든 조각을 본다', async () => {
  const { month, ...seen } = await scene('queries');
  assert.equal(month.by_month.parts, 1);
  const rows = book.experimentRows(0);
  Object.values(seen).forEach((kinds, i) => Object.values(kinds).forEach(({ parts, blocks }, k) => {
    const cell = rows[i][k + 1];
    assert.equal(parts, count(cell, '조각'), rows[i][0]);
    assert.ok(Math.abs(blocks - count(cell, '블록')) <= Math.max(2, blocks * 0.05), `${rows[i][0]}: ${blocks}블록은 ${cell}과 다름`);
  }));
});

test('그림: 컬럼을 함수로 감싸면 가지치기가 되지 않는다', async () => {
  const seen = await scene('forms');
  const rows = book.figureOf('12월 주문을 세는데 몇 조각을 볼까?').rows.map(({ cells }) => text(cells[0]));
  assert.deepEqual(rows, [seen.range, seen.stable, seen.trunc, seen.extract].map((n) => `${n}개`));
  assert.deepEqual([seen.number, seen.both], [24, 1]);
});

test('카드: 조각의 수만큼 락을 얻는다', async () => {
  const seen = await scene('locks');
  const rows = book.chapter.sections.flatMap(({ blocks }) => blocks).find(({ card }) => card?.term.includes('락도')).card.figure.diagram.rows;
  assert.deepEqual(rows.map(({ cells }) => text(cells[2])), [`${seen.without}개`, `${seen.with}개`]);
});

test('표: 번호만으로는 유일 인덱스를 만들 수 없다', async () => {
  const { only, twice, first, again } = await scene('unique');
  const rows = book.experimentRows(1).map(([, result]) => result);
  assert.deepEqual(rows, [`실패 (${only.code})`, twice.ok ? '성공' : '실패', `실패 (${again})`]);
  assert.equal(first, true);
});

test('카드: 옮겨 가는 행을 함께 고치면 나눈 테이블에서만 실패한다', async () => {
  assert.deepEqual(await scene('moving'), { no_split: 'ok', by_status: '40001' });
});

test('원고의 코드: 번호에서 달을 꺼내 한 조각만 본다', async () => {
  const { found, parts, month } = await scene('lookup');
  assert.deepEqual([found, parts, month], [true, 1, ['2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z']]);
  const { monthOf } = await book.evaluate('번호에서 달을 꺼내 함께 찾기', {}, ['monthOf']);
  assert.equal(monthOf(202601000001)[0].toISOString(), '2026-01-01T00:00:00.000Z');
});
