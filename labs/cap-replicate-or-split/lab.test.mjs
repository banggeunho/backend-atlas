// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { bySeller, share, shardLoads } from './shards.mjs';

const book = openChapter('capacity/07-replicate-or-split');
const { withReplicas, ceiling, withShards } = await book.evaluate('레플리카를 더했을 때의 처리량', {}, ['withReplicas', 'ceiling', 'withShards']);
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));
const textOf = (cell) => cell.text ?? cell;

test('표: 조각 수와 가장 큰 조각', () => {
  for (const [shards, ...cells] of book.experimentRows(0)) {
    const biggest = [0, 20].map((spread) => Math.max(...shardLoads(number(shards), { spread })));
    assert.deepEqual(cells, biggest.flatMap((one) => [`${(one * 100).toFixed(1)}%`, `${withShards(1, one).toFixed(1)}배`]));
  }
  assert.equal((share[0] * 100).toFixed(1), '5.7');
});

test('그림: 레플리카를 더했을 때의 배수', () => {
  const rows = book.figureOf('대수를 늘리면 몇 배까지 받을까?').rows;
  for (const { label, cells } of rows) {
    const expected = [0.05, 0.2, 0.5].map((writes) => (label === '끝없이' ? ceiling(1, writes) : withReplicas(1, writes, number(label))));
    cells.forEach((cell, i) => assert.equal(number(textOf(cell)), Number(expected[i].toFixed(1))));
  }
});

test('글에서 셈한 값', () => {
  assert.equal(withReplicas(1000, 0.5, 4), 1600);
  assert.equal(1 / (0.05 + 0.25 + 0.10), 2.5);
  assert.equal(0.8 + 0.2 * 16, 4);
  const left = 0.5 * 0.3; // 쓰기의 70%가 사라진 뒤
  assert.equal(Math.round(100 * left / (0.5 + left)), 23);
  assert.ok(withShards(1, 0.17) < 6);
});

test('글: 조각을 4개에서 8개로 늘리면 절반쯤이 옮겨 간다', () => {
  const moved = share.filter((_, seller) => bySeller(seller, 4) !== bySeller(seller, 8)).length / share.length;
  assert.ok(Math.abs(moved - 0.5) < 0.02);
});
