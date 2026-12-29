// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { WAYS, measure } from './lists.mjs';

const book = openChapter('data-collection/03-moving-list');
const { readAll } = await book.evaluate('끝까지 갔을 때만 전체라고 말하기', {}, ['readAll']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-list', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());

const burst = () => { let pages = 0; return (list) => { pages += 1; if (pages === 25) list.remove(100); }; };
const comma = (n) => `${n.toLocaleString('en')}개`;

test('표: 바뀌지 않는 값으로 세운 줄만 빠지지 않는다', () => {
  const rows = Object.keys(WAYS).map((way) => [
    measure(way, (list) => list.remove(2)).missed, measure(way, burst()).missed,
    measure(way, (list) => list.update(20)).missed, measure(way, (list) => list.add(2)).twice,
  ]).map(([a, b, c, twice]) => [...[a, b, c].map(comma), `${twice}번`]);
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

// 10번째 쪽은 60개만, 30번째 쪽은 비었지만 다음 커서가 있다.
const uneven = (after) => {
  const page = after ?? 1;
  const ids = Array.from({ length: 100 }, (_, i) => ({ id: (page - 1) * 100 + i + 1 }));
  const items = page === 30 ? [] : ids.slice(0, page === 10 ? 60 : 100);
  return { items, next: page === 50 ? null : page + 1 };
};
const stopWhen = (rule) => {
  const seen = new Set();
  let after = null;
  for (;;) {
    const page = uneven(after);
    for (const { id } of page.items) seen.add(id);
    if (rule(page) || page.next === null) return seen.size;
    after = page.next;
  }
};
test('표: 다음 커서가 없을 때만 끝이다', async () => {
  const got = [stopWhen(({ items }) => items.length < 100), stopWhen(({ items }) => items.length === 0), (await readAll(uneven)).size];
  assert.deepEqual(got.map(comma), book.experimentRows(1).map((row) => row[1]));
});

test('끝을 알 수 없는 답과 되돌아오는 커서는 성공이 아니다', async () => {
  await assert.rejects(readAll(async () => ({ items: [] })), /끝을 알 수 없음/);
  await assert.rejects(readAll(async () => ({ items: [], next: 'a' })), /끝을 알 수 없음/);
  await assert.rejects(readAll(async (after) => ({ items: [], next: after === 'a' ? 'b' : 'a' })), /끝을 알 수 없음/);
  await assert.rejects(readAll(async (after) => { if (after) throw new Error('끊김'); return { items: [{ id: 1 }], next: 2 }; }), /끊김/);
});

test('조각을 따로 커밋해야 마지막 둘이 겹쳐도 전체가 끝난다', async () => {
  assert.deepEqual(await lab.run('collect-moving-list/scenes.mjs'), { together: true, sameTransaction: false, later: [false, true], oneLeft: false });
});
