// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { judge, makeProducts } from './offers.mjs';

const book = openChapter('data-collection/08-common-model');
const { CONVERT, won } = await book.evaluate('판매처마다 다른 변환기', {}, ['CONVERT', 'won']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-model', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());
const rowsOf = (index) => book.experimentRows(index).map(([, ...rest]) => rest);

test('표: 빈 가격을 0으로 두면 최저가가 0원이 된다', () => {
  const products = makeProducts();
  const meant = (vendor, raw) => CONVERT[vendor === 'ga' ? 'ga' : 'na'](raw).price;
  const ways = [(vendor, raw) => won(raw.price) ?? 0, (vendor, raw) => meant(vendor, raw) ?? 0, meant];
  const rows = ways.map((way) => judge(products, way)).map(({ wrong, zero }) => [`${wrong}개`, `${zero}개`]);
  assert.deepEqual(rows, rowsOf(0));
});

test('표: 규칙마다 따로 두면 다시 변환하는 동안 온 원문을 잃지 않는다', async () => {
  const seen = await lab.run('collect-common-model/scenes.mjs');
  assert.deepEqual(seen.map(({ wrong, mixed }) => [`${wrong}개`, mixed ? '예' : '아니요']), rowsOf(1));
  assert.deepEqual(seen[3].opened, [0, 1, 0]);
});

test('변환기는 뜻을 맞추고, 모르는 값은 null로 둔다', () => {
  assert.deepEqual(CONVERT.ga({ price: '21,000원', delivery: 3000 }), { price: 18000, ship: 3000 });
  assert.deepEqual(CONVERT.ga({ price: 21000 }), { price: null, ship: null });
  assert.deepEqual(CONVERT.na({ price: 20000, ship_fee: '2,500' }), { price: 20000, ship: 2500 });
  assert.deepEqual(CONVERT.na({ price: 20000, sale_price: 18500, ship_fee: 0 }), { price: 18500, ship: 0 });
  assert.deepEqual(CONVERT.ga({ price: 2000, delivery: 3000 }), { price: null, ship: 3000 });
  assert.deepEqual(['문의', '', null, '-100', '1.5', '1원2', '1,2', '9007199254740993', [12], 0].map(won), [...Array(9).fill(null), 0]);
});
