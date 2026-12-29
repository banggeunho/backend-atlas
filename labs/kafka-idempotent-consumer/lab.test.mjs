// 원고의 표와 코드를 그대로 실행해 견준다. 재고가 몇 개 줄었는지와 화면에 남은 상태를 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-idempotent-consumer/scenes.mjs';
const book = openChapter('kafka/12-idempotent-consumer');
const textOf = (cell) => cell.text ?? cell;
let lab;
before(async () => {
  lab = await startLab({ name: 'node-kafka-idempotent-consumer', memory: 170, heap: 96, appMemory: 215, db: { memory: 100 }, settings: { 'group.min.session.timeout.ms': 1000 } });
});
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});

test('표: 오프셋은 Kafka가 다시 준 것만, 이벤트 번호는 세 길을 모두 가린다', async () => {
  const seen = await lab.run(SCENES, 'sources');
  const rows = ['died', 'relay', 'dlq'].map((source) => ['none', 'offset', 'event'].map((how) => `${seen[how][source]}개`));
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...cells]) => cells));
});

test('그림: 거르지 않는 코드가 다시 받으면, 기록이 있어도 또 줄어든다', async () => {
  assert.deepEqual(await lab.run(SCENES, 'deploy'), { 'none-event': 2, 'none-record': 2, 'record-event': 1, 'event-record': 2 });
});

test('표: 늦게 온 옛 상태는 버전을 견줘야 버려진다', async () => {
  const { overwrite, once, version } = await lab.run(SCENES, 'late');
  assert.deepEqual([overwrite, once, version], book.experimentRows(1).map((row) => row.at(-1)));
});

test('코드와 본문: 두 번 넣는 시험이 통과하고, 겹쳐도 한 번이며, 기록을 지우면 또 줄어든다', async () => {
  assert.deepEqual(await lab.run(SCENES, 'handler'), { failed: '상품이 없음', kept: 0, tests: 1, together: 5, afterDelete: 2 });
});

test('그림: 기록의 키에는 맡은 일의 이름이 들어가야 한다', async () => {
  const names = ['처리 안 됨', '한 번', '두 번'];
  const { number, group, task } = await lab.run(SCENES, 'keys');
  const rows = book.figureOf('기록의 키에 무엇이 들어가야 할까?').rows.map(({ cells }) => cells.map(textOf));
  assert.deepEqual([number, group, task].map((counts) => counts.map((n) => names[n])), rows);
});
