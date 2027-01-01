import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBooks, readShelves, readVideos } from '../src/content.mjs';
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

test('실제 권은 모두 묶음에 들어 있다', () => assert.deepEqual(checkShelves(readShelves('content'), readBooks('content'), readVideos('videos')), []));

test('첫 화면에 내세운 증상과 영상이 그 묶음의 것인지 본다', () => {
  const books = [{ slug: 'network', shelf: 'basics', chapters: [{ slug: '01-dns' }] }];
  const videos = [{ id: 'inside', chapter: 'network/01-dns' }, { id: 'outside', chapter: 'redis/01-cache' }];
  const pick = (symptom, video) => checkShelves([{ ...shelves[0], symptom, video }], books, videos);
  assert.deepEqual(pick('network/01-dns', 'inside'), []);
  assert.deepEqual(pick('redis/01-cache', 'outside'), ['basics: 묶음에 없는 장 redis/01-cache', 'basics: 묶음에 없는 영상 outside']);
});
