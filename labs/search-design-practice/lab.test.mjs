// 이 권의 원고에 있는 코드로 설계를 만들고, 여섯 가지 일을 OpenSearch에 넣어 표와 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { events, prepare } from './scenes.mjs';

const book = openChapter('search/16-design-practice');
let search;
let code;
before(async () => {
  code = {
    ...await book.evaluate('상품의 칸 정하기', {}, ['properties']),
    ...await book.evaluate('모두 맞게, 없으면 느슨하게', {}, ['makeQuery']),
    ...await book.evaluate('엔진이 답하지 못할 때', { AbortSignal }, ['searchOr']),
    ...await openChapter('search/06-sync').evaluate('답을 보고 할 일을 나누기', {}, ['sortOut']),
    ...await openChapter('search/10-overload').evaluate('손님이 적은 글을 다듬기', {}, ['clean']),
  };
  search = await startSearch({ name: 'node-pg-search-design' });
  await prepare(search, code);
});
after(() => search?.stop());

test('표: 여섯 가지 일과 두 설계', async () => {
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1, 3)), await events(search, code));
});

test('원고의 코드: 답이 늦으면 정한 시간에 그만둔다', async () => {
  const slow = (signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 2000, ['늦은 답']);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); });
  });
  assert.deepEqual(await code.searchOr(slow, async () => [1, 2], 30), { from: 'fallback', ids: [1, 2] });
  assert.deepEqual(await code.searchOr(async () => [7], async () => [1]), { from: 'search', ids: [7] });
});

test('글: 2천만 개면 40GiB가 넘어 샤드가 하나로는 모자란다', async () => {
  const { planShards } = await openChapter('search/08-shards').evaluate('처음 샤드 수를 어림하기', {}, ['planShards']);
  assert.ok((20_000_000 * 2048 * 1.1) / 1024 ** 3 > 40);
  assert.ok(planShards({ products: 20_000_000, bytesEach: 2048, grow: 1 }) > 1);
});

test('글: 60%는 소수점을 버려 세 글자 말은 조각 하나만 맞아도 나온다', async () => {
  await search.load('products_v1', [{ id: 50, name: '아이스크림', price: 1000, selling: true }]);
  assert.deepEqual(await search.ids('products', { query: code.makeQuery('아이뽄', 'loose') }), ['50']);
});
