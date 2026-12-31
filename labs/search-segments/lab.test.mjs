// 두 표를 OpenSearch에서 다시 만들고, 원고의 코드를 그대로 실행한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { prepare, T1, T2 } from './scenes.mjs';

const book = openChapter('search/03-segments');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-segments' }); await prepare(search); });
after(() => search?.stop());

test('표: 넣은 상품이 보이는 때', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));
test('표: 고칠 때마다 남는 옛 문서', async () => assert.deepEqual(book.experimentRows(1), await T2(search)));

test('원고의 코드: 답을 받았을 때는 검색에 있다', async () => {
  const { publish } = await book.evaluate('보일 때까지 기다려 답하기', {}, ['publish']);
  await publish(search, { id: 7, name: '새 상품' });
  assert.deepEqual(await search.ids('products', { query: { match: { name: '상품' } } }), ['7']);
});

test('원고의 코드: 넣다가 실패해도 새로 고침 설정을 되돌린다', async () => {
  const { fill } = await book.evaluate('한꺼번에 넣을 때 새로 고침 멈추기', {}, ['fill']);
  const setting = async () => (await search.call('GET', 'products/_settings')).products.settings.index.refresh_interval;
  let during;
  await assert.rejects(fill(search, 'products', async () => { during = await setting(); throw new Error('도중에 실패'); }), /도중에 실패/);
  assert.deepEqual([during, await setting()], ['-1', '1s']);
});

test('원고의 코드: 멈추라는 요청의 응답만 잃어도 되돌린다', async () => {
  const { fill } = await book.evaluate('한꺼번에 넣을 때 새로 고침 멈추기', {}, ['fill']);
  let lost = false;
  const flaky = { call: async (method, path, body) => {
    const answer = await search.call(method, path, body);
    if (!lost) { lost = true; throw new Error('응답을 잃음'); }
    return answer;
  } };
  await assert.rejects(fill(flaky, 'products', async () => assert.fail('넣지 않는다')), /응답을 잃음/);
  assert.equal((await search.call('GET', 'products/_settings')).products.settings.index.refresh_interval, '1s');
});
