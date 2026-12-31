// 원고의 표와 코드를 그대로 실행해 견준다. 처리가 제한 시간을 넘긴 컨슈머를 그룹에서 빠지게 한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-group-membership/scenes.mjs';
const book = openChapter('kafka/07-group-membership');
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
let lab;
before(async () => { lab = await startLab({ name: 'node-kafka-group-membership', memory: 170, heap: 96, appMemory: 330, settings: { 'group.min.session.timeout.ms': 1000 } }); });
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});
const times = (numbers, n) => numbers.filter((seen) => seen === n).length;
// 두 번 넘게 저장한 번호의 범위를 원고의 말로 바꾼다.
const progress = ({ saved }) => {
  const again = [...new Set(saved)].filter((n) => times(saved, n) >= 3);
  if (again.length) return `${Math.min(...again)}~${Math.max(...again)}를 되풀이`;
  assert.deepEqual(saved, Array.from({ length: 12 }, (_, i) => i));
  return '0~11을 한 번씩';
};
const particle = (text) => text.replace('11를', '11을');

test('표: 묶음을 제한 안에 끝내지 못하면 같은 묶음을 되풀이한다', async () => {
  const seen = await lab.run(SCENES, 'loop');
  const rows = ['eight', 'marked', 'two', 'kafkajs', 'heartbeat'].map((name) => [particle(progress(seen[name])), String(seen[name].left ?? '없음')]);
  assert.deepEqual(rows, cells(1));
});

test('표: 그룹에서 빠진 컨슈머도 저장하고, 커밋만 거절된다', async () => {
  const seen = await lab.run(SCENES, 'evicted');
  const twice = ({ first, next }) => String(times([...first.saved, ...next.saved], 1));
  const late = ({ first }) => (first.refused.length ? `${first.refused[0]}로 거절` : '완료로 돌아옴');
  assert.deepEqual(['confluent', 'kafkajs'].map((name) => [twice(seen[name]), late(seen[name])]), cells(0));
  // Confluent의 늦은 커밋도 브로커는 거절했다(25는 UNKNOWN_MEMBER_ID).
  assert.deepEqual(seen.confluent.first.answer, [0, 25]);
});

test('본문: 이벤트 루프를 막으면 kafkajs만 그룹에서 빠진다', async () => {
  const seen = await lab.run(SCENES, 'blocked');
  assert.deepEqual([seen['blocked-kafkajs'].during, seen['blocked-confluent'].during], [[1, 2], []]);
});

test('본문: Confluent 클라이언트는 설정한 간격의 두 배까지 기다린다', async () => {
  const { short, long } = await lab.run(SCENES, 'stuck');
  assert.ok(short.took >= 2800 && short.took < 5500, `${short.took}ms`);
  assert.ok(long.took >= 11_500 && long.took < 15_000, `${long.took}ms`);
});
