// 원고의 코드를 모형에 끼워 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { sale } from './model.mjs';

const book = openChapter('traffic/11-accept-async');
const { decide } = await book.evaluate('접수할지 정하기', {}, ['decide']);
const comma = (n) => n.toLocaleString('en');
const lasts = (seconds) => (seconds >= 600 ? `${Math.floor(seconds / 60)}분` : `${Math.round(seconds)}초`);

test('표: 얼마나 접수하느냐에 따라 나중에 안 된 주문과 기다림', () => {
  const ways = [() => ({ status: 202 }), (now) => decide(now, Infinity), (now) => decide(now, 30), (now) => decide(now, 15)];
  const rows = ways.map((way) => {
    const [usual, slowed] = [sale(way), sale(way, { slowAt: 20, slow: 100 })];
    assert.equal(usual.sold, 30_000);
    return [`${comma(usual.sorry)}명`, lasts(usual.longest), lasts(slowed.longest), `${comma(slowed.left)}개`];
  });
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), rows);
});

test('원고의 코드: 재고가 없으면 409, 오래 걸리면 503, 아니면 202', () => {
  assert.deepEqual(decide({ waiting: 4000, speed: 400, stock: 1 }, 30), { status: 202, about: 11 });
  assert.deepEqual(decide({ waiting: 4000, speed: 100, stock: 1 }, 30), { status: 503, retryAfter: 11 });
  assert.equal(decide({ waiting: 11_999, speed: 400, stock: 1 }, 30).status, 202);
  assert.equal(decide({ waiting: 12_000, speed: 400, stock: 1 }, 30).status, 503);
  assert.deepEqual(decide({ waiting: 0, speed: 400, stock: 0 }, 30), { status: 409 });
  assert.equal(decide({ waiting: 10, speed: 0, stock: 1 }, 30).status, 503);
});

test('원고의 코드: 접수, 늦어짐, 끝남을 다르게 말한다', async () => {
  const { tell } = await book.evaluate('접수한 주문의 상태를 말하기', {}, ['tell']);
  const waiting = { state: 'accepted', dueAt: 60_000 };
  assert.deepEqual(tell(waiting, 20_000, 1), { text: '접수됐습니다. 40초 안에 결과를 알려 드립니다', askAgain: 20 });
  assert.equal(tell(waiting, 20_000, 1.2).askAgain, 24);
  assert.match(tell({ ...waiting, state: 'paying' }, 90_000, 1).text, /다시 결제하지 마세요/);
  assert.deepEqual(tell(waiting, 60_000, 1), { text: '늦어지고 있습니다. 아직 결제되지 않았습니다', askAgain: 10 });
  assert.deepEqual(tell({ ...waiting, state: 'done' }, 90_000), { text: '주문이 확정됐습니다' });
  assert.equal(tell({ ...waiting, state: 'failed', reason: '카드가 거절됐습니다' }, 0).text, '안 됐습니다. 카드가 거절됐습니다');
});
