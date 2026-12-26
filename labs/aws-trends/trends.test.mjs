import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leastOutstanding, limited, roundRobin, simulate } from './balance.mjs';
import { createCache, readTags } from './cache.mjs';
import { PAGES, tagsOf } from './catalog.mjs';

const filled = () => {
  const cache = createCache();
  cache.put('/products/1', 'a', 'product:1');
  cache.put('/best', 'b', 'list:best, product:1, product:2');
  cache.put('/products/2', 'c', 'product:2');
  return cache;
};
const requests = (...items) => items.map(([at, work]) => ({ at, work }));

test('태그는 앞의 50개만 읽고 앞뒤 공백과 대소문자를 무시한다', () => {
  const tags = readTags(Array.from({ length: 60 }, (_, i) => ` Product:${i} `).join(','));
  assert.equal(tags.size, 50);
  assert.ok(tags.has('product:49') && !tags.has('product:50'));
});

test('태그로 지우면 주소와 상관없이 그 태그가 있는 항목만 지운다', () => {
  const cache = filled();
  assert.equal(cache.invalidate(['#PRODUCT:1']), 2);
  assert.equal(cache.get('/products/2').body, 'c');
});

test('와일드카드는 경로에만 통하고 태그에는 통하지 않는다', () => {
  assert.equal(filled().invalidate(['/products/*']), 2);
  assert.equal(filled().invalidate(['#product:*']), 0);
});

test('인기 상품 목록은 태그가 50개를 넘고 목록 태그가 맨 앞에 있다', () => {
  const tags = tagsOf(PAGES.find(({ path }) => path === '/best'));
  assert.equal(tags.length, 101);
  assert.equal(tags[0], 'list:best');
});

test('정확한 주소를 모두 지우면 상품과 목록 태그로 지운 것과 같은 화면이 지워진다', () => {
  const remaining = (items) => {
    const cache = createCache();
    PAGES.forEach((page) => cache.put(page.path, '', tagsOf(page).join(',')));
    cache.invalidate(items);
    return PAGES.filter(({ path }) => cache.get(path)).map(({ path }) => path);
  };
  const paths = PAGES.filter(({ products }) => products.includes(63)).map(({ path }) => path);
  assert.deepEqual(paths, ['/products/63', '/categories/1/0', '/best', '/events/3']);
  assert.deepEqual(remaining(paths), remaining(['#product:63', '#list:best']));
});

test('차례로 고르면 노는 서버가 있어도 겹칠 수 있다', () => {
  const results = simulate(requests([0, 3000], [100, 100], [500, 100]), 2, roundRobin());
  assert.deepEqual(results[2], { overlap: 2, waited: 2500 });
});

test('적은 곳을 고르면 노는 서버로 보내고, 모두 바쁘면 기다리게 한다', () => {
  const results = simulate(requests([0, 3000], [100, 100], [500, 1000], [600, 100]), 2, leastOutstanding());
  assert.deepEqual(results.map(({ waited }) => waited).slice(0, 3), [0, 0, 0]);
  assert.ok(results[3].waited > 0);
});

test('상한에 닿은 서버만 있으면 거절한다', () => {
  const results = simulate(requests([0, 1000], [100, 1000], [1000, 100]), 1, limited(1)());
  assert.deepEqual(results, [{ overlap: 1, waited: 0 }, { rejected: true }, { overlap: 1, waited: 0 }]);
});
