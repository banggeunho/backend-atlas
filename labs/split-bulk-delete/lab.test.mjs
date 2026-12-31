// 원고의 코드와 표를 그대로 실행해 견준다. 시간은 재지 않고 행, 블록, 파일의 크기를 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/01-bulk-delete');
const number = (text) => Number(text.replace(/[^\d.]/g, ''));
const near = (value, want, ratio = 0.1) => assert.ok(Math.abs(value - want) <= want * ratio, `${value}은 ${want}과 다름`);
const scene = (name) => lab.run('split-bulk-delete/scenes.mjs', name);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-split-delete' }); });
after(() => lab.stop());

test('표: 나눠 지우면 잃는 양과 파일의 크기가 줄고, WAL은 비슷하다', async () => {
  const { once, batches } = await scene('compare');
  const [, cut, size, wal] = book.experimentRows(0);
  assert.deepEqual([once.afterCut, batches.afterCut], [0, 100_000]);
  assert.deepEqual(cut.slice(1), ['0건', '10만 건']);
  assert.deepEqual([once.left, batches.left], [0, 0]);
  [once, batches].forEach((seen, i) => { near(seen.grown, number(size[i + 1]), 0.02); near(seen.wal, number(wal[i + 1]), 0.2); });
});

test('표: 맨 앞부터 고르면 갈수록 많이 읽고, 이어서 고르면 그대로다', async () => {
  const seen = Object.values(await scene('walk'));
  book.experimentRows(1).forEach(([, first, last, sum], i) => {
    assert.equal(seen[i].left, 0);
    near(seen[i].first, number(first)); near(seen[i].last, number(last)); near(seen[i].sum, number(sum));
  });
});

test('그림: 붙잡고 고르면 기다리지 않고, 보관한 알림이 남는다', async () => {
  const seen = Object.values(await scene('kept'));
  const text = (cell) => cell.text ?? cell;
  book.figureOf('보관을 누른 알림은 살아남을까?').rows.forEach(({ cells }, i) =>
    assert.deepEqual(cells.map(text), [seen[i].waited ? '기다림' : '안 기다림', seen[i].kept ? '남음' : '지워짐']));
  assert.equal(seen[2].count, 3, '건너뛴 만큼 다음 것을 더 고른다');
});

test('삭제가 먼저 끝나면 보관은 0건으로 끝난다', async () => {
  assert.deepEqual(await scene('late'), { waited: true, rowCount: 0 });
});

test('카드: 가리키는 컬럼에 인덱스가 없으면 지우는 행마다 끝까지 읽는다', async () => {
  assert.deepEqual(await scene('child'), { without: { seq: 100, idx: 0 }, with: { seq: 0, idx: 100 } });
});

test('원고의 두 코드를 이으면 만료된 것만 모두 지운다', async () => {
  const { total, left, alive, onlyLive } = await scene('whole');
  assert.ok(onlyLive);
  assert.deepEqual([total, left, alive], [200_000, 0, 100_000]);
});

test('묶음의 크기는 느리면 반으로, 빠르면 조금씩 바뀌고, 걸린 만큼 쉬며 늦은 레플리카를 기다린다', async () => {
  const [sizes, naps, took] = [[], [], [100, 300, 100]];
  let [now, late] = [0, 1];
  const removeBatch = async (_, { size }) => {
    sizes.push(size);
    if (took.length === 0) return undefined;
    now += took.shift();
    return { at: 'x', id: 1, count: size };
  };
  const { cleanUp, nextSize } = await book.evaluate('걸린 시간만큼 쉬기', {
    db: null, removeBatch, stopped: () => false, replicaIsLate: async () => late-- > 0, clock: { now: () => now, sleep: async (ms) => { naps.push(ms); } },
  }, ['cleanUp', 'nextSize']);
  assert.equal(await cleanUp('2026-12-01'), 1000 + 1500 + 750);
  assert.deepEqual([sizes, naps], [[1000, 1500, 750, 1250], [100, 1000, 300, 100]]);
  assert.deepEqual([nextSize(120, 999), nextSize(4900, 1)], [100, 5000]);
});

test('그림: 초당 1만 건으로 지울 때의 셈', () => {
  const hours = (count) => count / 10_000 / 3600;
  assert.deepEqual([hours(1e8).toFixed(1), (hours(3e6) * 60).toFixed(0), hours(3e8).toFixed(1), hours(9e8).toFixed(0)], ['2.8', '5', '8.3', '25']);
  assert.equal(9e8 - 10_000 * 86_400, 36_000_000);
});
