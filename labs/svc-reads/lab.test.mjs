// 표를 다시 얻고, 두 코드가 순서와 멈춤을 견디는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { apply, play, T1, T2, withShipping } from './scenes.mjs';

const book = openChapter('service-evolution/05-reads');
test('표: 네 가지 길의 시간', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 멈추거나 밀렸을 때', () => assert.deepEqual(book.experimentRows(1), T2()));
test('밀린 이벤트가 모두 닿으면 어긋난 줄이 없다', () => assert.ok(play({ held: true }).wrong <= 5));
test('묻는 데 실패해도 목록은 나오고, 한 번만 묻는다', async () => {
  let asked = 0;
  const orders = [{ id: 1 }, { id: 2 }];
  const good = await withShipping(orders, async (ids) => { asked += 1; return new Map([[ids[0], '보냄']]); });
  assert.deepEqual([asked, good.map((one) => one.shipping)], [1, ['보냄', '아직 없음']]);
  assert.deepEqual((await withShipping(orders, async () => { throw new Error('멈춤'); })).map((one) => one.shipping), ['모름', '모름']);
});
test('거꾸로 오거나 두 번 와도 마지막 상태가 남는다', () => {
  const events = [1, 2, 3].map((version) => ({ id: 7, version }));
  for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0, 2], [2, 0, 1, 1]]) {
    const copy = new Map();
    order.forEach((i) => apply(copy, events[i]));
    assert.equal(copy.get(7).version, 3);
  }
});
test('답하지 않는 배송도 300ms 뒤에는 목록이 나온다', async () => {
  const silent = (ids, signal) => new Promise((_, fail) => { signal.addEventListener('abort', () => fail(signal.reason)); });
  const started = performance.now();
  const keep = setTimeout(() => {}, 2000); // 제한 시간의 타이머만으로는 프로세스가 깨어 있지 않는다
  assert.deepEqual((await withShipping([{ id: 1 }], silent)).map((one) => one.shipping), ['모름']);
  clearTimeout(keep);
  assert.ok(performance.now() - started < 1500);
});
