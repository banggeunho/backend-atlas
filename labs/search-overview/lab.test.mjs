// 다섯 상품이 사라진 자리를 OpenSearch에서 다시 찾고, 원고의 코드가 같은 자리를 내는지 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { bringAll, parts, prepare, T1 } from './scenes.mjs';

const book = openChapter('search/00-overview');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-overview' }); await prepare(search); });
after(() => search?.stop());

test('표: 다섯 상품이 사라진 자리', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));

test('원고의 코드: 같은 자리를 찾고, DB의 값으로 다시 넣으면 둘만 나온다', async () => {
  const { findStop } = await book.evaluate('사라진 자리 찾기', {}, ['findStop']);
  const stops = async () => Promise.all(['가', '나', '다', '라', '마'].map((id) => findStop(parts(search), id)));
  assert.deepEqual(await stops(), book.experimentRows(0).map(([, stop]) => stop));
  assert.equal(await findStop(parts(search), 'other0'), '첫 쪽에 나옴');
  // DB의 지금 값으로 다시 넣는다. “나”의 틀린 가격은 그대로다
  await bringAll(search);
  assert.deepEqual(await stops(), ['첫 쪽에 나옴', '엔진에 없음', '단어가 다름', '첫 쪽에 나옴', '뒤쪽에 있음']);
});
