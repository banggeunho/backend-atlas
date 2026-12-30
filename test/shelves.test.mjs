import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBooks, readShelves } from '../src/content.mjs';
import { checkShelves } from '../src/shelves.mjs';

const shelves = [{ id: 'basics', title: '기본기', about: '설명입니다.' }];

test('권이 없는 묶음과, 묶음을 적지 않았거나 잘못 적은 권을 찾는다', () => {
  assert.deepEqual(checkShelves(shelves, [{ slug: 'network', shelf: 'basics' }]), []);
  assert.deepEqual(checkShelves(shelves, [{ slug: 'a' }, { slug: 'b', shelf: 'basic' }]), ['basics: 권이 없음', 'a: 없는 묶음 undefined', 'b: 없는 묶음 basic']);
});

test('묶음의 제목과 설명은 비거나 길지 않고, id는 겹치지 않는다', () => {
  const found = checkShelves([...shelves, { id: 'basics', title: '가'.repeat(15), about: '' }], [{ slug: 'network', shelf: 'basics' }]);
  assert.equal(found.length, 3);
});

test('실제 권은 모두 묶음에 들어 있다', () => assert.deepEqual(checkShelves(readShelves('content'), readBooks('content')), []));
