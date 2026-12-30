// 원고의 코드를 모형에 끼워 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { line, seats } from './model.mjs';

const book = openChapter('traffic/06-queue-number');
const { nextAsk } = await book.evaluate('언제 다시 물을지 정하기', {}, ['nextAsk']);
const comma = (n) => n.toLocaleString('en');
const rowsOf = (index) => book.experimentRows(index).map((row) => row.slice(1));

test('표: 묻는 방법과 가장 바쁜 1초', () => {
  const own = line(() => 2, { shared: false });
  const rows = [line(() => 2), line(() => 10), line(nextAsk)].map(({ origin, most, late }) => [`1초에 ${origin}번`, `1초에 ${comma(most)}번`, `${late.toFixed(1)}초`]);
  assert.deepEqual(rowsOf(0), [[`1초에 ${comma(own.origin)}번`, '그대로 넘김', `${own.late.toFixed(1)}초`], ...rows]);
});

test('표: 부른 번호에 자리를 잡아 두는 시간', () => {
  const [steady, sudden] = [() => 0.3, (t) => (t < 300 ? 0.3 : 0.05)];
  const rows = [{ hold: 60 }, { hold: 30 }, { hold: 10 }, {}, { gate: true }].map((way) => [steady, sudden].flatMap((away) => {
    const { perSec, most } = seats({ ...way, away });
    return [`${perSec}명`, `${comma(most)}명`];
  }));
  assert.deepEqual(rowsOf(1), rows);
  assert.equal(seats({ gate: true, away: sudden }).waited, 1);
});

test('원고의 코드: 차례가 오면 0, 멀면 30초까지, 속도가 0이어도 묻는다', () => {
  const middle = () => 0.5;
  assert.equal(nextAsk(100, { serving: 100, speed: 400 }, middle), 0);
  assert.equal(nextAsk(4100, { serving: 100, speed: 400 }, middle), 5);
  assert.equal(nextAsk(400_000, { serving: 0, speed: 400 }, middle), 30);
  const rows = book.figureOf('얼마나 남았을 때 얼마나 쉴까?').rows.slice(0, 4);
  const asked = rows.map(({ label }) => nextAsk(Number(label.replace(/\D/g, '')), { serving: 0, speed: 400 }, middle));
  assert.deepEqual(asked.map((wait) => `${wait}초`), rows.map(({ cells }) => cells[1].text ?? cells[1]));
  assert.equal(nextAsk(101, { serving: 100, speed: 0 }, middle), 30);
  assert.equal(nextAsk(100, { serving: 100, speed: 0 }, middle), 0);
  assert.equal(nextAsk(101, { serving: 100, speed: 400, done: true }, middle), null);
});

test('원고의 코드: 고친 번호, 남의 표, 지난 행사의 표는 들어오지 못한다', async () => {
  const { give, canEnter } = await book.evaluate('번호표에 서명하고 문에서 확인하기', { createHmac, timingSafeEqual, key: 'test' }, ['give', 'canEnter']);
  const who = { event: 'e4', user: '77' };
  const ticket = give('e4', '77', 84_100);
  assert.deepEqual([[0, 84_099], [0, 84_100], [84_099, 90_000], [84_100, 90_000]].map(([old, last]) => canEnter(ticket, who, { old, last })), [false, true, true, false]);
  assert.equal(canEnter(ticket.replace('84100', '100'), who, { old: 0, last: 90_000 }), false);
  assert.equal(canEnter(ticket, { ...who, user: '78' }, { old: 0, last: 90_000 }), false);
  assert.equal(canEnter(ticket, { ...who, event: 'e5' }, { old: 0, last: 90_000 }), false);
  assert.equal(canEnter('엉뚱한 값', who, { old: 0, last: 90_000 }), false);
});
