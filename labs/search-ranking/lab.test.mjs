// 점수와 순서를 OpenSearch에서 다시 얻고, 원고의 셈이 엔진의 점수와 같은지 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { capped, prepare, repeated, T1, T2 } from './scenes.mjs';

const book = openChapter('search/04-ranking');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-ranking' }); await prepare(search); });
after(() => search?.stop());

test('표: 단어마다의 점수', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));
test('표: 판 수를 섞는 방법과 순서', async () => assert.deepEqual(book.experimentRows(1), await T2(search)));
test('글: 스무 번 적어도 두 배쯤이다', async () => assert.deepEqual(await repeated(search), ['1.4', '1.8', '2.1']));

test('원고의 셈이 엔진의 점수와 같다', async () => {
  const { score } = await book.evaluate('단어 하나의 점수', {}, ['score']);
  const { explanation } = await search.call('POST', 'rank/_explain/b', { query: { match: { name: '케이스' } } });
  const values = {};
  const walk = ({ value, description, details }) => { values[description.split(',')[0]] = value; details.forEach(walk); };
  walk(explanation);
  const mine = score({ having: values.n, times: values.freq ?? 1 }, { length: values.dl }, { all: values.N, average: values.avgdl });
  assert.ok(Math.abs(mine - explanation.value) < 1e-4, `${mine} ${explanation.value}`);
});

test('원고의 쿼리가 실험에 쓴 것과 같다', () => {
  assert.deepEqual(JSON.parse(book.codeOf('판 수를 조금만 더하기')).query, capped);
});

test('미리 맞혀 보기: 드문 단어가 맞은 쪽이 위다', async () => {
  await search.load('rank', [{ id: 'mirror', name: '아이폰 거울', sold: 1 }]);
  const ids = await search.ids('rank', { query: { match: { name: '아이폰 케이스' } }, size: 5 });
  assert.ok(ids.indexOf('mirror') < ids.indexOf('c') || !ids.includes('c'));
});

test('글: 흔한 단어만 찾으면 이름 점수가 1.5보다 작다', async () => {
  const { hits } = await search.call('POST', 'rank/_search', { query: { match: { name: '운동화 검정' } }, size: 1 });
  assert.ok(hits.max_score > 0.8 && hits.max_score < 1.5, String(hits.max_score));
});

test('글: 하나로 줄이기만 하면 갤럭시 케이스보다 위이고, 길이까지 안 따지면 같다', async () => {
  const name = (norms) => ({ type: 'text', norms });
  await search.create('dedupe', { properties: { long: name(true), flat: name(false) } });
  const docs = [['d', '케이스'], ['c', '갤럭시 케이스'], ['x', '나이키 여름 운동화 검정 250']];
  await search.load('dedupe', docs.map(([id, text]) => ({ id, long: text, flat: text })));
  const scores = async (field) => Object.fromEntries((await search.call('POST', 'dedupe/_search', { query: { match: { [field]: '케이스' } } })).hits.hits.map((hit) => [hit._id, hit._score]));
  const [long, flat] = [await scores('long'), await scores('flat')];
  assert.ok(long.d > long.c);
  assert.equal(flat.d, flat.c);
});
