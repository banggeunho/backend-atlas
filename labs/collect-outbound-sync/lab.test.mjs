// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { play } from './line.mjs';

const book = openChapter('data-collection/13-outbound-sync');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-outbound', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());
const rowsOf = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
const comma = (n) => n.toLocaleString('en');
const spoken = (seconds) => {
  if (seconds < 60) return `${Math.ceil(seconds)}초`;
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
};

test('표: 한 상품에 하나씩 보내고 번호를 함께 보내야 옛 값이 남지 않는다', async () => {
  const { prices, ...rest } = await lab.run('collect-outbound-sync/scenes.mjs');
  assert.deepEqual(prices.map((price) => [`${comma(price)}원, ${price === 19000 ? '맞음' : '틀림'}`]), rowsOf(0));
  assert.deepEqual(rest, { other: null, rest: null, lateDone: 0, back: { same: 0, resend: 21000 }, ranks: ['mug', 'pan', 'flask'],
    again: { no: [2, 2], old: 0, stolen: null, now: 1 }, added: ['new', 4] });
});

test('표: 급한 것에 길을 내주면 품절이 설명 뒤에 서지 않는다', () => {
  const ways = [{ merge: false, urgentFirst: false }, { merge: true, urgentFirst: false }, { merge: true, urgentFirst: true }];
  assert.deepEqual(ways.map(play).map(({ sent, slowest }) => [`${comma(sent)}번`, spoken(slowest)]), rowsOf(1));
});
