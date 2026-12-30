// 두 표를 다시 세고, 원고의 쿼리와 커서로 PostgreSQL의 목록을 끝까지 받는다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open, tables } from '../contract-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('api-contract/08-pagination');
let lab;
let seen;
before(async () => { lab = await open('page'); seen = await tables(lab, 'pagination'); });
after(() => lab?.stop());

test('표: 받는 동안 바뀌는 목록', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 이어 가는 조건', () => assert.deepEqual(book.experimentRows(1), T2()));
test('원고의 쿼리: 같은 시각이 섞여도 한 번씩 모두 받고, 시각을 Date로 바꾸면 빠진다', () => {
  assert.deepEqual(seen.exact, [200, 200]);
  assert.deepEqual(seen.digits, [60, 60]);
  assert.ok(seen.cut[1] < 200);
  assert.match(seen.plan, /orders_list/);
});
test('원고의 코드: 망가지거나 조건이 다른 커서를 거절한다', async () => {
  const { page, unpack } = await book.evaluate('커서를 싸고 풀기', { Buffer, Error }, ['page', 'unpack']);
  const rows = Array.from({ length: 3 }, (_, i) => ({ id: String(9 - i), at: '2026-12-30 00:00:00+00' }));
  const { items, next } = page(rows, 2, 'paid');
  assert.equal(items.length, 2);
  assert.equal(unpack(next, 'paid').id, '8');
  assert.equal(page(rows, 3, 'paid').next, null);
  const made = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  for (const bad of [next.slice(1), '', 'x', made(null), made({ v: 2 }), made({ v: 1, filter: 'paid', at: 1, id: '8' }), made({ v: 1, filter: 'paid', at: 'a', id: '8' }), made({ v: 1, filter: 'paid', at: '2026-12-30T00:00:00Z', id: '8;' })]) assert.throws(() => unpack(bad, 'paid'), /cursor/);
  assert.throws(() => unpack(next, 'canceled'), /cursor/);
});
