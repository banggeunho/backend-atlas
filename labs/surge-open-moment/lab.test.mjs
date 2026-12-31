// 원고의 코드로 가격을 고르고, 모형의 결과를 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { closing, watch } from './model.mjs';

const book = openChapter('traffic/03-open-moment');
const { clockFrom, priceAt, accept } = await book.evaluate('시각을 맞추고 가격 고르기', {}, ['clockFrom', 'priceAt', 'accept']);
const people = (n) => `${n.toLocaleString('en')}명`;
const [OPEN, CLOSE] = [10, 11].map((hour) => Date.parse(`2027-01-05T${hour}:00:00+09:00`));
const item = { price: 20_000, plans: [{ from: OPEN, price: 15_000 }, { from: CLOSE, price: 20_000 }] };

test('표: 가격을 바꾸는 방법과 이르거나 늦게 본 손님', () => {
  const rows = ['batch', 'rendered', 'device', 'synced'].map(watch).map(({ late, early, worst }) => [people(late), people(early), `${worst.toFixed(1)}초`]);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), rows);
});

test('표: 더 받는 시간과 거절', () => {
  const rows = [0, 1, 3, 5, 10].map(closing).map(({ refused, passed }) => [people(refused), people(passed)]);
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), rows);
});

test('원고의 코드: 정각의 앞뒤에서 가격이 바뀌고, 본 가격이 다르면 받지 않는다', () => {
  assert.deepEqual([OPEN - 1, OPEN, CLOSE - 1, CLOSE].map((now) => priceAt(item, now)), [20_000, 15_000, 15_000, 20_000]);
  assert.equal(priceAt({ price: 100, plans: [] }, OPEN), 100);
  const seen = [[20_000, OPEN - 1000], [15_000, OPEN - 1000], [15_000, OPEN + 1000], [20_000, OPEN + 1000]].map(([price, now]) => accept(item, price, now));
  assert.deepEqual(seen, [{ ok: true, price: 20_000 }, { ok: false, price: 20_000 }, { ok: true, price: 15_000 }, { ok: false, price: 15_000 }]);
});

test('원고의 코드: 끝난 뒤 3초까지만 할인가를 받고, 시작할 때는 옛 가격을 받지 않는다', () => {
  const at = (seen, now) => accept(item, seen, now, 3000);
  assert.deepEqual([at(15_000, CLOSE + 2000), at(20_000, CLOSE + 2000)], [{ ok: true, price: 15_000 }, { ok: true, price: 20_000 }]);
  assert.deepEqual([at(15_000, CLOSE + 3000), at(15_000, CLOSE + 4000)], [{ ok: false, price: 20_000 }, { ok: false, price: 20_000 }]);
  assert.deepEqual(at(20_000, OPEN + 1000), { ok: false, price: 15_000 });
  assert.equal(accept(item, 15_000, CLOSE + 1).ok, false);
});

test('원고의 코드: 맞춘 시계는 길의 차이의 절반만 틀린다', async () => {
  const wrongBy = async (go, back) => {
    let real = 0; // 화면의 tick은 real + 5000에서 시작한다.
    const ask = async () => { real += go; const server = OPEN + real; real += back; return server; };
    const now = await clockFrom(ask, () => real + 5000);
    real += 60_000;
    return now() - (OPEN + real);
  };
  assert.deepEqual([await wrongBy(40, 40), await wrongBy(300, 100), await wrongBy(100, 300)], [0, 100, -100]);
});
