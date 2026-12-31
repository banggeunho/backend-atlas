import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/00-overview');
const bytes = ([, ...sizes]) => sizes.map((size) => Number(size.match(/\d+/)[0]) * (size.endsWith('MB') ? 1e6 : 1e3));

for (const [index, make] of [scenes.T1, scenes.T2].entries()) {
  test(`표 ${index + 1}: 두 DB가 읽은 양`, { timeout: 300_000 }, async () => {
    const [seen, written] = [await make(), book.experimentRows(index)];
    assert.deepEqual(seen.map(([label]) => label), written.map(([label]) => label));
    // 페이지에 담긴 모양에 따라 조금 달라질 수 있어 20% 안에서 맞는지 본다
    seen.forEach((row, at) => bytes(row).forEach((size, side) => assert.ok(Math.abs(size - bytes(written[at])[side]) <= size * 0.2, `${row}`)));
  });
}
