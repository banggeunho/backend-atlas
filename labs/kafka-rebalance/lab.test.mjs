// 원고의 표와 코드를 그대로 실행해 견준다. 컨슈머 한 대를 바꾸며 남은 둘이 하는 일을 센다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-rebalance/scenes.mjs';
const book = openChapter('kafka/08-rebalance');
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
const SESSION = 6000;
let lab;
before(async () => { lab = await startLab({ name: 'node-kafka-rebalance', memory: 180, heap: 96, appMemory: 325, settings: { 'group.min.session.timeout.ms': 1000 } }); });
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});

test('표: 즉시 방식만 모두 내려놓고, 알리지 않고 끝나면 세션 제한까지 기다린다', async () => {
  // 장면을 함께 돌리면 컨테이너의 스레드 수 한도를 넘는다.
  const seen = { ...await lab.run(SCENES, 'eager'), ...await lab.run(SCENES, 'fixed'), ...await lab.run(SCENES, 'next') };
  const { term, kill } = await lab.run(SCENES, 'ending');
  const rows = ['eager', 'cooperative', 'next', 'fixed'].map((name) => [`${seen[name].left}개`, `${seen[name].joined}개`]);
  assert.deepEqual(rows, cells(0));
  assert.deepEqual(Object.values(seen).map(({ repeated }) => repeated), [0, 0, 0, 0, 0]);
  assert.equal(seen.kafkajs.left, 4);

  // 세션 제한은 마지막 하트비트부터 센다. 하트비트 간격과 재는 오차만큼 앞뒤로 둔다.
  const when = ({ took }) => {
    if (took < SESSION / 2) return '곧바로';
    assert.ok(took > SESSION - 1000 && took < SESSION + 3000, `${took}ms`);
    return '세션 제한이 지난 뒤';
  };
  assert.deepEqual([term, kill].map((end) => [when(end), end.repeated ? '있음' : '없음']), cells(1));
});

test('그림: 같은 정적 이름 둘과, 섞인 방식의 결과', async () => {
  const same = await lab.run(SCENES, 'same');
  assert.ok(same.classic.both > 0 && same.classic.together > 0);
  assert.equal(same.next.next, 0);
  assert.match(same.next.errors[1][0], /Fatal error/);
  assert.ok(same.next.old > 10);
  const mixed = await lab.run(SCENES, 'mixed');
  assert.equal(mixed.cooperative.done, 0);
  assert.match(mixed.cooperative.errors[0], /Inconsistent group protocol/);
  assert.ok(mixed.next.done > 0);
  assert.deepEqual([mixed.cooperative.all, mixed.next.all], [600, 600]);
});

test('코드: 원고의 설정으로 읽고, 원고의 종료 처리로 커밋하고 나간다', async () => {
  assert.deepEqual(await lab.run(SCENES, 'code'), { exit: 0, committed: { 0: 10, 1: 10 } });
});
