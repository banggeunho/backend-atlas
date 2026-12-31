// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { WAYS, play } from './days.mjs';

const book = openChapter('data-collection/04-changes-only');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-changes', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('collect-changes-only/scenes.mjs', scene);

test('표: 변경 목록만으로는 말없이 바뀐 상품이 남는다', () => {
  const rows = Object.keys(WAYS).map((way) => play(way)).map(({ perDay, wrong }) => [`${perDay.toLocaleString('en')}번`, `${wrong}개`]);
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
  assert.ok(play('both').slowest < 7);
});

test('표: 읽은 번호까지만 끝내야 묻는 사이에 온 신호가 남는다', async () => {
  const rows = (await run('signals')).map(({ calls, right }) => [`${calls}번`, right ? '맞음' : '틀림']);
  assert.deepEqual(rows, book.experimentRows(1).map(([, ...rest]) => rest));
});

test('늦게 돌아온 워커의 답은 버린다', async () => {
  assert.deepEqual(await run('lateWorker'), { hidden: null, counts: [1, 0], price: 22000 });
});

test('그대로면 304만 오고, 내용이 없으면 조건 없이 묻는다', async () => {
  const seen = await run('conditional');
  assert.deepEqual(seen.statuses, [200, 304, 200, 200]);
  assert.deepEqual(seen.flags, [true, false, true, true]);
  assert.deepEqual([seen.kept, seen.onlyTag, seen.changed], ['{"price":21000}', '{"price":21000}', '{"price":22000}']);
});
