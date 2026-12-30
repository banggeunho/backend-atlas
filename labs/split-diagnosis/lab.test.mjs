// 원고의 조회를 그대로 실행해 고장마다의 모양을 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/12-diagnosis');
const count = (n) => `${n.toLocaleString('en-US')}건`;
const scene = (name) => lab.run('split-diagnosis/scenes.mjs', name);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-split-diag' }); });
after(() => lab.stop());

test('표: 여섯 고장이 남기는 모양', async () => {
  const seen = Object.values(await scene('shapes'));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ old, fresh, only_old, only_new, changed, hours }) =>
    [`${Math.abs(old - fresh)}건 차이`, count(only_old), count(only_new), count(changed), `${hours}시간`]));
  const [late, gap, dual, , split] = seen;
  assert.equal(split.only_old + split.only_new + split.changed, 136);
  assert.deepEqual([dual.old, dual.fresh], [19_015, 18_846]);
  assert.ok(late.hours < 4 && gap.first.startsWith('2026-11-30T22'), '9시의 틈이 7시 주문까지 어긋나게 한다');
});

test('본문: 늦은 것은 다시 세면 사라지고, 시각은 모두 9시간씩 밀려 있다', async () => {
  assert.deepEqual(await scene('again'), { only_old: 0, only_new: 0, changed: 0 });
  assert.deepEqual(await scene('shift'), { kinds: 1, hours: 9, left: 19_015 });
});

test('표: 원본에서 다시 가져와도 새 DB가 더 새로운 행은 남는다', async () => {
  const { before: was, after: now, kept } = await scene('repair');
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)),
    ['only_old', 'changed', 'only_new'].map((kind) => [count(was[kind]), count(now[kind])]));
  assert.deepEqual(kept, { amount: 77, version: 9 });
});
