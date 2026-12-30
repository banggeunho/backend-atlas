import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/11-storage');

test('표 1: 물음마다 읽은 양은 앞 권의 값과 같다', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('저장소를 고르는 함수의 답이 순서도의 답과 같다', async () => {
  const { pickStore } = await book.evaluate('물음을 보고 저장소 고르기', {}, ['pickStore']);
  assert.equal(pickStore({ truth: true, scan: true }), 'PostgreSQL');
  assert.equal(pickStore({ search: true }), '검색');
  assert.equal(pickStore({ scan: true, live: true }), 'ClickHouse');
  assert.equal(pickStore({ scan: true }), 'BigQuery');
  assert.equal(pickStore({}), 'PostgreSQL');
});
