// 원고의 코드로 만든 쿼리를 PostgreSQL에서 실행해 표와 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('security/10-injection');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-sec-inject' }); });
after(() => lab?.stop());
const scene = (name) => lab.run('sec-injection/scenes.mjs', name);

test('표: 이어 붙임과 값으로 넘김', async () => {
  const word = (ids) => (ids === '오류' ? ids : `${ids.length}줄${ids.includes(4) ? ', 남의 것까지' : ''}`);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), (await scene('value')).map((row) => row.map(word)));
});

test('표: 정렬할 열을 넣는 세 방법', async () => {
  const names = { '3,1,2': '가격 순서', '2,1,3': '원가 순서', '1,2,3': '기본 순서' };
  const { rows, list, odd } = await scene('sort');
  // 값으로 넘긴 정렬은 순서가 정해지지 않는다. 여기서는 넣은 순서대로 나왔다.
  const got = rows.map(([glued, bound, picked]) => [names[glued], names[bound] === '기본 순서' ? '정렬되지 않음' : bound, names[picked]]);
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), got);
  assert.deepEqual([list, odd], [[1, 3], [3, 2, 1]]);
});

test('원고의 코드: %를 보통 글자로 찾는다', async () => {
  assert.deepEqual(await scene('like'), { raw: [3], all: [1, 2, 3], safe: [3], none: [] });
});
