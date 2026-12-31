// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { play } from './names.mjs';

const book = openChapter('data-collection/10-field-priority');
const { choose } = await book.evaluate('칸마다 정한 순서로 고르기', {}, ['choose']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-priority', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());
const rowsOf = (index) => book.experimentRows(index).map(([, ...rest]) => rest);

test('표: 정한 순서로 고르면 수집한 순서에 흔들리지 않는다', () => {
  const { last, rank } = play(choose);
  assert.deepEqual([last, rank].map((n) => [`${n.toLocaleString('en')}번`]), rowsOf(0));
});

test('값이 온 순서를 바꿔도 같은 것을 고른다', () => {
  const values = [{ source: 'zz', value: 'z' }, { source: 'da', value: 'd' }, { source: 'ga', value: null }];
  assert.equal(choose('name', values).source, 'da');
  assert.equal(choose('name', values.toReversed()).source, 'da');
  assert.equal(choose('name', [...values, { source: 'person', value: 'p' }]).source, 'person');
  assert.equal(choose('name', [{ source: 'ga', value: null }]), null);
});

test('표: 상품을 먼저 잡아야 담당자의 값이 화면에 남는다', async () => {
  const { names, again, fromNull, ...late } = await lab.run('collect-field-priority/scenes.mjs');
  assert.deepEqual(names.map((name) => [name]), rowsOf(1));
  assert.deepEqual([again, fromNull], [0, 1]);
  assert.deepEqual(late, { kept: '새 이름', released: '새 이름', empty: null, closed: '가의 이름' });
});
