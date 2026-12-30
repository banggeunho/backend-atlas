// 세 설계와 여섯 가지 일을 PostgreSQL에서 실행해 표와 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('security/17-design-practice');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-sec-design' }); });
after(() => lab?.stop());
const scene = (name) => lab.run('sec-design-practice/scenes.mjs', name);

test('표: 여섯 가지 일과 세 설계', async () => {
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1, 4)), await scene('attacks'));
});

test('원고의 SQL: 하나만 기다리고, 알린 지 이틀 뒤에 적용되고, 적용된 것은 취소되지 않는다', async () => {
  assert.deepEqual(await scene('normal'), { one: 1, two: '23505', silent: 0, early: 0, before: '옛 계좌', after: '새 계좌', late: 0 });
});
