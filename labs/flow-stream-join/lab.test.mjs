import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/08-stream-join');

test('표 1: 기다리는 시간과 못 찾은 짝', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
