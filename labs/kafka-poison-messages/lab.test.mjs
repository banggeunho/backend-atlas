// 원고의 표와 코드를 그대로 실행해 견준다. 메시지가 정산, DLQ 가운데 어디로 갔는지 센다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-poison-messages/scenes.mjs';
const book = openChapter('kafka/10-poison-messages');
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
const textOf = (cell) => cell.text ?? cell;
let lab;
before(async () => { lab = await startLab({ name: 'node-kafka-poison-messages', memory: 170, heap: 96, appMemory: 325, settings: { 'group.min.session.timeout.ms': 1000 } }); });
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});

test('표: 오류를 가르지 않으면 정상 메시지까지 잃거나 옮긴다', async () => {
  const seen = await lab.run(SCENES, 'four');
  const rows = ['again', 'skip', 'all', 'split'].map((how) => [seen[how].done.length, seen[how].moved.length, seen[how].lost.length, seen[how].left].map((n) => `${n}건`));
  assert.deepEqual(rows, cells(0));
  assert.deepEqual(seen.split.moved, [2]);
});

test('그림: 옮긴 뒤 커밋하면 두 건, 커밋한 뒤 옮기면 없음', async () => {
  const { after: twice, before: none } = await lab.run(SCENES, 'move');
  assert.deepEqual([twice, none].map(({ count }) => ({ 0: '없음', 2: '두 건' })[count]), book.figureOf('옮기는 도중에 죽으면 어떻게 될까?').rows.map(({ cells: [left] }) => textOf(left)));
  assert.deepEqual(twice.headers, [['from', 'move-moveThenCommit/0/0'], ['error', '금액이 음수']]);
});

test('표: 멈추고 정상으로 돌아오면 처리하지 않고 지나간다', async () => {
  const { returns, retry, mixed, taken } = await lab.run(SCENES, 'due');
  const when = ({ done }) => (done.length === 1 && done[0].late >= 0 ? '때가 된 뒤 한 번' : '안 됨');
  assert.deepEqual([returns, retry].map((seen) => [when(seen), String(seen.committed)]), cells(1));
  assert.deepEqual(mixed.done.map(({ id }) => id), [0, 1]);
  assert.ok(mixed.done[1].late > 3000);
  assert.equal(when(taken), '때가 된 뒤 한 번');
});

test('그림: 재시도 토픽을 돌면 늦은 결제 완료가 취소를 덮는다', async () => {
  const states = await lab.run(SCENES, 'order');
  assert.deepEqual(states, book.figureOf('결제 완료를 옮기면 마지막 상태는 무엇일까?').rows.map(({ cells: [, state] }) => textOf(state)));
});
