// 원고의 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COUNTS, DEMAND, saturated } from '../cap-scale-limits/shop.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('capacity/00-overview');
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));

test('표: 무엇을 늘리느냐에 따른 처리량', () => {
  const cases = [[{}, {}], [{}, { db: 16 }], [{}, { app: 24 }], [{}, { app: 24, db: 16 }], [{ counter: 0 }, { app: 24, db: 16 }]];
  const rates = cases.map(([demand, counts]) => saturated({ ...DEMAND, ...demand }, { ...COUNTS(6), ...counts }).perSecond);
  assert.deepEqual(book.experimentRows(0).map(([, rate, times]) => [number(rate), times]), rates.map((rate) => [Math.round(rate), `${(rate / rates[0]).toFixed(1)}배`]));
});

test('행사 날의 값은 1장과 13장에서 온 것이다', () => {
  const card = book.chapter.sections[2].blocks.find((block) => block.card).card;
  const cells = card.figure.diagram.rows.map((row) => row.cells.map((cell) => number(cell.text ?? cell)));
  const [demand, design] = ['01-demand', '13-design-practice'].map((name) => openChapter(`capacity/${name}`));
  assert.equal(cells[1][0], number(demand.experimentRows(0)[3][2]));
  assert.equal(cells[1][1], number(design.chapter.situation.facts[1].value));
  assert.match(design.experimentRows(0)[4][0], new RegExp(`^${cells[2][1]}대.*DB ${cells[3][1]}개$`));
});
