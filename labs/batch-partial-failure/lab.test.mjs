// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/06-partial-failure');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-partial', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-partial-failure/scenes.mjs', scene);

test('표: 틀린 상품을 떼어 내는 방법마다 저장된 수와 문장 수', async () => {
  const cells = (await run('methods')).map((row) => row.map(([saved, sent]) => `${saved}개, ${sent}문장`));
  console.log(JSON.stringify(cells));
  assert.deepEqual(cells, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('그림: 멈추는 단위에 따라 저장된 상품', async () => {
  const { rows } = book.figureOf('한 공급사의 형식이 바뀌면 누가 영향을 받을까?');
  const found = await run('suppliers');
  const textOf = (cell) => cell.text ?? cell;
  Object.values(found).forEach((result, i) => {
    Object.values(result).forEach(({ saved }, k) => assert.equal(textOf(rows[i].cells[k]).split(',')[0], `${saved}개`));
  });
  assert.deepEqual(found.supplier.나, { saved: 0, failed: true, chunks: 1 });
  assert.equal(found.none.나.failed, false);
});

test('표: 재시도하는 층이 늘면 호출이 곱으로 는다', async () => {
  assert.deepEqual((await run('retries')).map((n) => [`${n}번`]), book.experimentRows(1).map(([, ...cells]) => cells));
});

test('오류를 셋으로 가르고, 모르는 것은 멈춘다', async () => {
  assert.deepEqual(await run('classes'), ['retry', 'retry', 'stop', 'retry', 'skip', 'stop', 'stop']);
});

test('겹치는 키는 넘기고, 적게 받은 공급사도 끝에서는 비율로 멈춘다', async () => {
  assert.deepEqual(await run('limits'), { duplicate: '23505', middle: false, last: true, few: false, oneOf50: true });
});

test('실패 기록은 묶음과 함께 되돌아가고 시도 횟수를 센다', async () => {
  assert.deepEqual(await run('failures'), { rolledBack: 0, rows: [{ run_no: 2, attempts: 2 }] });
});

test('COPY는 형식이 틀린 줄만 한도 안에서 건너뛴다', async () => {
  const { type, notNull, over } = await run('copy');
  assert.deepEqual([type, notNull], [2, '23502']);
  assert.notEqual(typeof over, 'number');
});
