// 비싼 검색의 거절을 OpenSearch에서 다시 얻고, 자리 모형과 원고의 코드를 확인한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { prepare, SHAPES, T1, T2 } from './scenes.mjs';

const book = openChapter('search/10-overload');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-overload' }); await prepare(search); });
after(() => search?.stop());

test('표: 검색 모양마다 드는 일과 거절', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));
test('표: 자리 넷을 나눠 쓰는 모형', async () => assert.deepEqual(book.experimentRows(1), await T2()));

test('글: 상품마다 셈하는 검색이 단어 하나를 찾는 검색보다 오래 걸린다', async () => {
  const median = async (query) => {
    const times = [];
    for (let i = 0; i < 21; i += 1) {
      const start = performance.now();
      await search.call('POST', 'shop/_search?request_cache=false', { size: 10, track_total_hits: true, query });
      times.push(performance.now() - start);
    }
    return times.sort((a, b) => a - b)[10];
  };
  const term = await median({ term: { code: '3kab' } });
  assert.ok(await median(SHAPES['상품마다 코드를 셈']) > term * 3);
});

test('원고의 코드: 기호를 빼고 길이와 단어 수를 줄인다', async () => {
  const { clean } = await book.evaluate('손님이 적은 글을 다듬기', {}, ['clean']);
  assert.equal(clean(' *a* '), 'a');
  assert.equal(clean('****'), '');
  assert.equal(clean('ＡＢＣ (운동화~2)'), 'ABC 운동화 2');
  assert.equal(clean('가 '.repeat(100)).split(' ').length, 10);
  assert.ok(clean('가'.repeat(500)).length === 60);
});

test('원고의 코드: 자리가 차면 바로 거절하고, 실패해도 자리를 돌려준다', async () => {
  const { makeGate } = await book.evaluate('비싼 검색의 자리를 정하기', {}, ['makeGate']);
  const gate = makeGate(1);
  let finish;
  const first = gate(() => new Promise((resolve) => { finish = () => resolve({ status: 200 }); }));
  assert.equal((await gate(async () => ({ status: 200 }))).status, 429);
  finish();
  assert.equal((await first).status, 200);
  await assert.rejects(gate(async () => { throw new Error('끊김'); }), /끊김/);
  assert.equal((await gate(async () => ({ status: 200 }))).status, 200);
});
