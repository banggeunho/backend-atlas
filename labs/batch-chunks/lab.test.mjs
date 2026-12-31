// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/04-chunks');
const MIDNIGHT = '2026-12-28T00:00:00+09:00';
let lab;
before(async () => {
  lab = await startLab({ name: 'node-pg-batch-chunks', dbMemory: 352, appMemory: 128 });
  lab.sql(`CREATE TABLE orders (id bigint PRIMARY KEY, seller_id int, amount int, paid_at timestamptz);
    INSERT INTO orders SELECT n, n % 100, 1000, '${MIDNIGHT}'::timestamptz + n * interval '50 ms' FROM generate_series(1, 1500000) n;
    CREATE TABLE skewed (id bigint PRIMARY KEY, seller_id int, paid_at timestamptz, amount int DEFAULT 1000);
    INSERT INTO skewed SELECT n * 3 + (n / 1000) * 5000, CASE WHEN n % 40 < 28 THEN 1 ELSE n % 40 - 26 END, '${MIDNIGHT}'::timestamptz + n * interval '100 ms' FROM generate_series(1, 100000) n;
    INSERT INTO skewed SELECT id + 1, 1, paid_at + interval '1 day' FROM skewed WHERE id % 100 = 0;`);
});
after(() => lab?.stop());
const read = async (method) => {
  lab.sql('DROP TABLE IF EXISTS notes; CREATE TABLE notes (n int) WITH (autovacuum_enabled = false); INSERT INTO notes SELECT generate_series(1, 100)');
  return lab.start('batch-chunks/reader.mjs', [method]);
};

test('표: 한 번에 읽으면 죽고, 커서는 정리를 막고, 묶음은 둘 다 아니다', async () => {
  const all = await read('all');
  assert.equal(all.code, 134);
  assert.match(all.err, /heap out of memory/);
  const rows = [['메모리를 넘겨 죽음', '-']];
  for (const method of ['cursor', 'key']) {
    const { code, out, err } = await read(method);
    assert.equal(code, 0, err);
    const { cleaned, sum } = JSON.parse(out.trim().split('\n').at(-1));
    assert.equal(sum, 1_500_000_000);
    rows.push(['끝남', cleaned ? '됨' : '안 됨']);
  }
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...cells]) => cells));
});

test('표: 판매자로 나누면 몰리고, 잘게 나누면 고르다', async () => {
  const seller = await lab.run('batch-chunks/scenes.mjs', 'seller');
  const { sizes, count, done, twice } = await lab.run('batch-chunks/scenes.mjs', 'chunks');
  assert.deepEqual([sizes, count, twice], [[1000], 100, 0]);
  assert.equal(done.reduce((a, b) => a + b, 0), 100_000);
  const [bySeller, byChunk] = book.experimentRows(1).map(([, cell]) => cell);
  assert.equal(`${seller[0]}건`, bySeller);
  assert.match(byChunk, /약 25000건/);
  assert.ok(Math.max(...done) <= 27_000, done.join(' '));
});
