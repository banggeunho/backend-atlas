// 원고의 표를 8장의 변환기로 다시 만들어 견준다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { FAULTS, walk } from './path.mjs';

const book = openChapter('data-collection/00-overview');
const { CONVERT } = await openChapter('data-collection/08-common-model').evaluate('판매처마다 다른 변환기', {}, ['CONVERT']);

test('표: 어느 단계가 틀려도 작업은 끝까지 돌고 값만 달라진다', () => {
  const rows = FAULTS.map((fault) => [...walk(fault, CONVERT).map((price) => `${price.toLocaleString('en')}원`), '성공']);
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('0장과 15장의 증상 지도가 같은 장을 가리킨다', async () => {
  const maps = await Promise.all(['00-overview', '15-diagnosis'].map(async (name) => {
    const { sections } = JSON.parse(await readFile(new URL(`../../content/data-collection/${name}.json`, import.meta.url), 'utf8'));
    const figures = sections.flatMap(({ blocks }) => blocks).map(({ figure, card }) => figure ?? card?.figure).filter(Boolean);
    return figures.find(({ answers }) => answers === '보이는 일마다 어느 장을 볼까?').diagram.rows.map(({ cells }) => cells[0]);
  }));
  assert.equal(maps[0].length, 9);
  assert.deepEqual(maps[0], maps[1]);
});
