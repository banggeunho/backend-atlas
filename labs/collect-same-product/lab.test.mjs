// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { makeCatalog, makeWays, score, typos } from './catalog.mjs';

const book = openChapter('data-collection/09-same-product');
const { checkDigit, isValid, gtinOf } = await book.evaluate('GTIN을 검사하고 길이 맞추기', {}, ['checkDigit', 'isValid', 'gtinOf']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-same', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());
const rowsOf = (index) => book.experimentRows(index).map(([, ...rest]) => rest);

test('표: 검사 숫자가 놓치는 실수가 있다', () => {
  const [one, next, skip] = typos(isValid, checkDigit).map((rate) => Math.round(rate * 100));
  assert.deepEqual([[`${one}%`], [`약 ${next}%`], [`${skip}%`]], rowsOf(0));
});

test('표: 번호와 속성이 모두 같을 때만 이으면 틀리게 이은 것이 없다', () => {
  const catalog = makeCatalog(checkDigit);
  const rows = Object.values(makeWays(gtinOf)).map((way) => score(way, catalog)).map(({ right, wrong, left }) => [`${right}개`, `${wrong}개`, `${left}개`]);
  assert.deepEqual(rows, rowsOf(1));
});

test('카드의 계산과 길이 맞추기', () => {
  assert.equal(checkDigit('831750426193'), 9);
  assert.equal(gtinOf('8317-5042 61939'), '08317504261939');
  const upc = `06123456789${checkDigit('06123456789')}`;
  assert.equal(gtinOf(upc), gtinOf(`0${upc}`));
  for (const start of ['20', '021', '041', '051', '98', '99']) {
    const body = start.padEnd(12, '5');
    assert.equal(gtinOf(body + checkDigit(body)), null, start);
  }
  for (const start of ['0', '2']) assert.equal(gtinOf(`${start}000000${checkDigit(`${start}000000`)}`), null);
  assert.equal(gtinOf(`9031707${checkDigit('9031707')}`), `0000009031707${checkDigit('9031707')}`);
  assert.deepEqual([null, '', '831750426193', '8317504261937', 'x', '00000000'].map(gtinOf).slice(1), [null, null, null, null, null]);
});

test('떼어 낸 짝은 자동 작업이 다시 잇지 못한다', async () => {
  assert.deepEqual(await lab.run('collect-same-product/scenes.mjs'), {
    first: 1, second: 0, during: 0, nextNight: 0, stale: 0, twice: 0, held: 0, moved: 1, back: 0, rows: [{ item: 1, same: false }, { item: 2, same: true }], news: [1, 2],
  });
});
