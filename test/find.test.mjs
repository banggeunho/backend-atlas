import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findIn } from '../src/client/find.mjs';
import { isBlank } from '../src/client/technique-search.mjs';

const entry = (kind, title, about = '', words = '') => ({ kind, title, about, href: '', words });

test('덜 만든 글자만 있으면 아직 찾지 않은 것으로 본다', () => {
  for (const query of ['', '  ', 'ㅈ']) {
    assert.ok(isBlank(query), query);
    assert.deepEqual(findIn([entry('장', '재고')], query), []);
  }
  assert.ok(!isBlank('재ㄱ'));
});

test('종류별로 묶고, 제목에 맞는 것을 앞에 놓는다', () => {
  const found = findIn([entry('용어', '재고 락'), entry('장', '주문', '재고가 틀립니다'), entry('장', '재고가 줄지 않는다'), entry('영상', '배포')], '재고');
  assert.deepEqual(found.map((g) => [g.kind, g.entries.map((e) => e.title)]), [['장', ['재고가 줄지 않는다', '주문']], ['용어', ['재고 락']]]);
});

test('많이 맞으면 몇 개만 보이되 전체 수를 알려 준다', () => {
  const [group] = findIn(Array.from({ length: 9 }, (_, i) => entry('장', `재고 ${i}`)), '재고');
  assert.deepEqual([group.total, group.entries.length], [9, 6]);
});
