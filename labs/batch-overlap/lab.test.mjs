// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/08-overlap');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-overlap', dbMemory: 256, appMemory: 192 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-overlap/scenes.mjs', scene);
const both = (n) => ({ 1: '하나만 시작', 2: '둘 다 시작' }[n]);

test('표: 도는 실행에만 건 유니크 인덱스가 셋을 모두 원하는 대로 한다', async () => {
  const found = (await run('start')).map(({ same, again, other }) => [both(same), again ? '시작' : '시작 못 함', other ? '시작' : '시작 못 함']);
  assert.deepEqual(found, book.experimentRows(0).map(([, ...cells]) => cells));
});

test('늦은 쪽은 0줄을 받고, 넘겨받은 뒤에는 주인이 같아도 세대가 다르다. 끝난 뒤 같은 요청을 다시 보내도 새로 시작하지 않는다', async () => {
  assert.deepEqual(await run('waits'), { retried: 0, first: 1, given: 1, second: 0, owner: 'a', taken: { started_by: 'a', generation: 2 } });
});

test('표: 막는 표시가 풀리는 때', async () => {
  const opened = ({ now, later }) => (now ? '시작 가능' : later ? '기한 뒤 시작 가능' : '막힘');
  const working = (text, isWorking) => (text !== '막힘' && isWorking ? `${text}, 옛것도 계속 돎` : text);
  const found = Object.values(await run('release')).map(({ early, dead, lost, long }) => {
    assert.deepEqual([early, lost.working], [false, true]);
    return [opened(dead), working(opened(lost), lost.working), working(long.started ? '시작 가능' : '막힘', long.working)];
  });
  assert.deepEqual(found, book.experimentRows(1).map(([, ...cells]) => cells));
});
