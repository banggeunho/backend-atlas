// 두 표를 OpenSearch에서 다시 얻고, 원고의 코드로 오타와 색을 푼다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { find, prepare, T1, T2 } from './scenes.mjs';

const book = openChapter('search/12-query-understanding');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-words' }); await prepare(search); });
after(() => search?.stop());

test('표: 오타를 봐주는 때', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));
test('표: 동의어의 방향', async () => assert.deepEqual(book.experimentRows(1), await T2(search)));

test('원고의 코드: 없을 때만 한 걸음씩 푼다', async () => {
  const { findGently } = await book.evaluate('한 걸음씩 풀어 찾기', {}, ['findGently']);
  const ask = (words) => findGently((query) => find(search, 'typo', query), words);
  assert.deepEqual(await ask('바지'), { step: 'exact', hits: ['면 바지'] });
  assert.deepEqual(await ask('아이뽄 케이스'), { step: 'typo', hits: ['아이폰 케이스'] });
  assert.deepEqual(await ask('은색 반지'), { step: 'some', hits: ['은 반지'] });
  assert.deepEqual(await ask('유리컵'), { step: 'exact', hits: ['유리컵'] });
  assert.deepEqual(await ask('캐이스'), { step: 'none', hits: [] });
  assert.deepEqual(await ask('냉장고'), { step: 'none', hits: [] });
});

test('원고의 코드: 색을 조건으로 옮긴다', async () => {
  const { understand } = await book.evaluate('아는 색을 조건으로 옮기기', {}, ['understand']);
  assert.deepEqual(understand('빨간 아이폰 케이스'), { words: '아이폰 케이스', color: '빨강' });
  assert.deepEqual(understand('constructor 케이스'), { words: 'constructor 케이스', color: null });
});

test('색만 적으면 남는 말이 없고, 빈 글로 이름을 물으면 0건이다', async () => {
  const { understand } = await book.evaluate('아는 색을 조건으로 옮기기', {}, ['understand']);
  assert.deepEqual(understand('빨강'), { words: '', color: '빨강' });
  assert.deepEqual(await find(search, 'typo', { match: { name: { query: '' } } }), []);
});

test('세 글자 단어는 AUTO로 늘 봐줘도 가까운 말이 섞인다', async () => {
  assert.deepEqual(await find(search, 'typo', { match: { name: { query: '유리컵', fuzziness: 'AUTO' } } }), ['유리컵', '유리병']);
  assert.deepEqual(await find(search, 'typo', { match: { name: { query: '바지', fuzziness: 'AUTO' } } }), ['면 바지']);
});
