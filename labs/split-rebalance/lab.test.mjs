// 옮기는 양은 모형으로, 옮기는 순간의 저장은 PostgreSQL 데이터베이스 둘로 확인한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { byRemainder, bySlots, makeMembers, moveSlots, nothing } from './model.mjs';

const book = openChapter('data-split/06-rebalance');
const scene = (name) => lab.run('split-rebalance/moving.mjs', name);
const biggest = (loads, fits) => loads.reduce((best, load, i) => (fits(i) && (best === undefined || load > loads[best]) ? i : best), undefined);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-split-move' }); });
after(() => lab.stop());

test('표: 바쁜 샤드의 칸만 덜면 적게 옮기고 고르게 된다', async () => {
  const { pickMoves } = await book.evaluate('뜨거운 샤드에서 옮길 칸 고르기', { biggest }, ['pickMoves']);
  const members = makeMembers();
  const seen = [nothing(members), byRemainder(members), bySlots(members), moveSlots(members, (loads, owners) => pickMoves(loads, owners, { shards: 8, limit: 1.1 }))];
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)),
    seen.map(({ moved, hottest }) => [`${(moved * 100).toFixed(1)}%`, `평균의 ${hottest.toFixed(1)}배`]));
});

test('코드: 이미 고르거나 옮길 수 없으면 멈춘다', async () => {
  const { pickMoves } = await book.evaluate('뜨거운 샤드에서 옮길 칸 고르기', { biggest }, ['pickMoves']);
  assert.deepEqual(pickMoves([5, 5, 5, 5], [0, 1, 0, 1], { shards: 2, limit: 1.1 }), []);
  assert.deepEqual(pickMoves([100, 1, 1, 1], [0, 1, 1, 1], { shards: 2, limit: 1.1 }), [], '칸 하나가 전부면 옮겨도 소용이 없다');
  assert.deepEqual(pickMoves([5, 5], [0, 0], { shards: 2, limit: 1.1 }), [{ slot: 0, from: 0, to: 1 }], '빈 샤드도 받을 수 있다');
});

test('표: 옛 샤드가 거절하지 않으면 저장이 조용히 사라진다', async () => {
  const { naive, guarded } = await scene('stale');
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), [naive, guarded].map(({ refused, inNew }) => [`${refused}건`, `${inNew}건`]));
});

test('코드: 칸을 닫으려면 진행 중인 저장이 끝나야 한다', async () => {
  assert.deepEqual(await scene('closing'), { waited: true, copied: 1, after: 0 });
});

test('카드: 새 샤드의 시퀀스가 뒤처져 있으면 번호가 겹친다', async () => {
  assert.deepEqual(await scene('numbers'), { failed: 200 });
});
