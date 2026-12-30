// 원고의 네 확인을 하나씩 빼며 다섯 요청을 넣고 표와 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('security/00-overview');
const { allowed, checks } = await book.evaluate('요청 하나에 묻는 네 가지', {}, ['allowed', 'checks']);
const real = { now: 100, session: { sellerId: 7, until: 200 }, origin: 'https://shop.example', order: { id: 101, sellerId: 7 }, sort: 'price' };
const bad = {
  '끊긴 로그인': { ...real, session: { sellerId: 7, until: 50 } },
  '다른 사이트의 버튼': { ...real, origin: 'https://other.example' },
  '남의 주문 번호': { ...real, order: { id: 102, sellerId: 8 } },
  '이상한 정렬': { ...real, sort: 'cost' },
};
const names = Object.keys(checks);
const labels = { login: '로그인', origin: '출처', owner: '주인', input: '허락한 글자' };
const row = (label, used) => [label, allowed(real, used) ? '통과' : '거절',
  Object.keys(bad).filter((name) => allowed(bad[name], used)).join(', ') || '없음'];

test('표: 확인을 하나씩 뺀다', () => {
  const rows = [row('없음', names), ...names.map((name) => row(labels[name], names.filter((one) => one !== name))), row('로그인만 남김', ['login'])];
  assert.deepEqual(book.experimentRows(0), rows);
});
