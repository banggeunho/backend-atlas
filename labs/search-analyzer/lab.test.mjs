// 두 표를 OpenSearch에서 다시 만든다. 원고의 설정으로 만든 분석기도 같은 단어를 내는지 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { settings } from '../search-common/analysis.mjs';
import { startSearch } from '../search-common/lab.mjs';
import { prepare, T1, T2 } from './scenes.mjs';

const book = openChapter('search/02-analyzer');
let search;
before(async () => { search = await startSearch({ name: 'node-pg-search-analyzer' }); await prepare(search); });
after(() => search?.stop());

test('표: 분석기마다 나온 단어', async () => assert.deepEqual(book.experimentRows(0), await T1(search)));
test('표: 분석기마다 찾은 상품', async () => assert.deepEqual(book.experimentRows(1), await T2(search)));

test('원고의 설정: 사전의 말은 하나로 읽고, 전각 글자는 반각으로 바꾼다', async () => {
  await search.call('PUT', 'book', JSON.parse(book.codeOf('한글 분석기 설정하기')));
  assert.deepEqual(await search.words('book', 'ko', '운동화를 에어팟'), ['운동화', '에어팟']);
  assert.deepEqual(await search.words('book', 'ko', 'ＡＢＣ'), ['abc']);
});

test('원고의 설정은 표를 만든 분석기와 같다', () => {
  const { tokenizer, filter, analyzer } = JSON.parse(book.codeOf('한글 분석기 설정하기')).settings.analysis;
  assert.deepEqual(tokenizer.words, settings.analysis.tokenizer.ko_words);
  assert.deepEqual(filter.drop, settings.analysis.filter.ko_drop);
  assert.deepEqual(analyzer.ko.filter.map((one) => (one === 'drop' ? 'ko_drop' : one)), settings.analysis.analyzer.ko.filter);
});
