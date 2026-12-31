// 원고의 표와 코드를 그대로 실행해 견준다. 토픽에 놓인 이벤트 번호의 순서를 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-outbox-relay/scenes.mjs';
const book = openChapter('kafka/05-outbox-relay');
const textOf = (cell) => cell.text ?? cell;
const lastCells = (answers) => book.figureOf(answers).rows.map(({ cells }) => textOf(cells.at(-1)));
let lab;
before(async () => { lab = await startLab({ name: 'node-kafka-outbox-relay', memory: 170, heap: 96, appMemory: 200, db: { memory: 130 } }); });
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});

test('표: 보낸 뒤에 표시하면 두 번 나가고, 먼저 표시하면 빠진다', async () => {
  assert.deepEqual((await lab.run(SCENES, 'die')).map((count) => `${count}건`), book.experimentRows(0).map((row) => row.at(-1)));
});

test('표: SKIP LOCKED는 같은 행을 동시에 가져가는 것만 막고, 락을 쥔 하나만 일하면 순서도 남는다', async () => {
  const { none, skip, one } = await lab.run(SCENES, 'two');
  assert.deepEqual([none, skip, one].map(({ log }) => log.join(' ')), book.experimentRows(1).map((row) => row.at(-1)));
  assert.deepEqual(one.meanwhile, []);
});

test('본문: 락을 쥔 발행기의 연결만 끊기면 옛것이 뒤에 다시 놓인다', async () => {
  const { log, error } = await lab.run(SCENES, 'cut');
  assert.deepEqual(log, [1, 2, 3, 4, 5, 6, 1, 2, 3]);
  assert.equal(error.length, 1);
});

test('그림: 늦게 커밋된 행은 번호로 읽으면 빠지고, 주문을 먼저 잠그면 순서가 맞는다', async () => {
  const { byNumber, unsent } = await lab.run(SCENES, 'late');
  assert.deepEqual([byNumber, unsent].map(({ log }) => log.join(', ')), book.figureOf('늦게 커밋된 1번은 언제 나갈까?').rows.at(-1).cells.map(textOf));
  const { order, outbox } = await lab.run(SCENES, 'same');
  assert.deepEqual([order, outbox].map((log) => log.join(', ')), lastCells('같은 주문의 두 이벤트는 순서대로 나갈까?'));
});
