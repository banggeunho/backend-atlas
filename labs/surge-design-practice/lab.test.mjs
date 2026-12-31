// 원고의 코드와 표를 모형과 견준다. 여닫는 규칙은 14장의 원고에서 읽는다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { event } from './model.mjs';

const book = openChapter('traffic/15-design-practice');
const { nextLevel } = await openChapter('traffic/14-control').evaluate('문을 얼마나 열지 정하기', {}, ['nextLevel']);
const run = (more) => event({ enter: 150, nextLevel, ...more });
const comma = (n) => n.toLocaleString('en');
const clock = (seconds) => (seconds === null ? '못 팔림' : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`);
const FAULTS = ['slow', 'refill', 'board', 'lost'];

test('표: 고장을 넣어도 더 팔지도 남기지도 않는다', () => {
  const rows = [null, ...FAULTS].map((fault) => run({ fault }))
    .map(({ soldBy, longest, over, left }) => [clock(soldBy), `${longest}초`, `${comma(over)}개`, `${comma(left)}개`]);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), rows);
  assert.ok(book.text.includes(`DB는 ${comma(run({ fault: 'refill' }).refused)}건을 더 거절`));
});

test('그림: 방어 하나를 빼면 생기는 일', () => {
  const [slow, refill, board, lost] = FAULTS.map((fault) => run({ fault, guard: false }));
  const cells = book.figureOf('같은 고장에서 방어를 하나씩 빼면 무엇이 될까?').rows.map((row) => row.cells[1]);
  assert.deepEqual(cells, [`확정을 ${slow.longest}초 기다림`, `${comma(refill.over)}개를 더 팖`, `${comma(board.left)}개가 남음`, `${comma(lost.left)}개가 남음`]);
});

test('표: 1초에 들이는 손님과 확정을 기다린 시간', () => {
  const rows = [400, 200, 150, 100].map((enter) => [clock(run({ enter }).soldBy), ...[true, false].map((guard) => `${run({ enter, fault: 'slow', guard }).longest}초`)]);
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), rows);
});

test('원고의 코드: 숫자 한 장', async () => {
  const { sheet } = await book.evaluate('행사 하나의 숫자 한 장', {}, ['sheet']);
  const { odds, needed, minutes, busy } = sheet({ people: 600_000, stock: 30_000, leaves: 0.3, enter: 150, confirm: 400 });
  assert.deepEqual([odds, needed, minutes.toFixed(1), Math.round(busy * 100)], [0.05, 42_858, '4.8', 26]);
});

test('원고의 코드: 끝난 주문을 먼저 보고, 안 됐다고 확인될 때만 자리를 돌려준다', async () => {
  const { receive } = await book.evaluate('주문 하나가 지나는 차례', {}, ['receive']);
  const back = [];
  const gates = { past: async () => null, inside: () => true, limit: () => 0, stock: { enter: async () => 1, giveBack: async (...ids) => { back.push(ids); } }, accept: async () => 'done' };
  const ask = (more) => receive({ user: '가', orderKey: 'K1', attempt: 'A1' }, { ...gates, ...more });
  const seat = (n) => ({ stock: { ...gates.stock, enter: async () => n } });
  const answers = [
    await ask({ past: async () => 'done', inside: () => false }), await ask({ inside: () => false }), await ask({ limit: () => 2 }),
    await ask(seat(0)), await ask(seat(-1)), await ask({}), await ask({ accept: async () => { throw new Error('답이 없음'); } }),
  ];
  assert.deepEqual(answers, ['done', 'line', 'slow', 'none left', 'try later', 'done', 'checking']);
  assert.equal(await ask({ accept: async () => 'sold out' }), 'sold out');
  assert.deepEqual(back, []);
  assert.equal(await ask({ accept: async () => 'refused' }), 'refused');
  assert.deepEqual(back, [['K1', 'A1']]);
});
