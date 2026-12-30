// 원고의 표는 모형으로, 조회용 테이블의 문장은 PostgreSQL로 확인한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { byOffset, counting, makeShards, newestFirst, topSellers } from './model.mjs';

const book = openChapter('data-split/05-cross-shard');
const SIZE = 20;
const shards = makeShards();
const truth = shards.flat().sort(newestFirst);
const sent = (counters) => `${counters.reduce((sum, one) => sum + one.sent, 0).toLocaleString('en-US')}건`;
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-split-cross' }); });
after(() => lab.stop());

test('표: 쪽 번호는 뒤로 갈수록 많이 받고, 이어 읽으면 늘 같다', async () => {
  const { readPage } = await book.evaluate('모든 샤드에서 이어 읽기', {}, ['readPage']);
  const [byPage, bySeek] = [{}, {}];
  let before;
  for (let page = 1; page <= 100; page += 1) {
    const counters = shards.map(counting);
    const got = await readPage(counters, { before, size: SIZE });
    assert.deepEqual(got.rows, truth.slice((page - 1) * SIZE, page * SIZE), `${page}쪽`);
    before = got.before;
    bySeek[page] = sent(counters);
  }
  for (const page of [1, 10, 100]) {
    const counters = shards.map(counting);
    assert.deepEqual(await byOffset(counters, page, SIZE), truth.slice((page - 1) * SIZE, page * SIZE));
    byPage[page] = sent(counters);
  }
  assert.deepEqual(book.experimentRows(0), [1, 10, 100].map((page) => [`${page}쪽`, byPage[page], bySeek[page]]));
});

test('표: 샤드마다 상위 몇 곳만 받으면 숫자가 틀린다', () => {
  assert.deepEqual(book.experimentRows(1), [10, 50, 200].map((each) => {
    const { sameSellers, sameCounts } = topSellers(shards, each);
    return [`${each}곳씩`, `10곳 가운데 ${sameSellers}곳`, `${sameCounts}곳`];
  }));
});

test('그림: 늦게 온 옛 내용이 새 내용을 덮지 않는다', async () => {
  const [naive, careful] = await lab.run('split-cross-shard/arrive.mjs');
  const rows = book.figureOf('취소한 주문이 되살아날까?').rows.map(({ cells }) => cells.map((cell) => cell.text ?? cell));
  assert.deepEqual(rows, naive.map((status, i) => [status, careful[i]]));
});
