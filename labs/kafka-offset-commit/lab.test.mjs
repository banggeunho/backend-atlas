// 원고의 표와 코드를 그대로 실행해 견준다. 컨슈머는 정한 자리에서 강제로 끝낸다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-offset-commit/scenes.mjs';
const book = openChapter('kafka/06-offset-commit');
let lab;
before(async () => {
  lab = await startLab({ name: 'node-kafka-offset-commit', memory: 170, heap: 96, appMemory: 330, settings: { 'group.min.session.timeout.ms': 1000 } });
});
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});
const list = (numbers) => numbers.join(', ') || '없음';
const times = ({ done }, number) => done.filter((n) => n === number).length;

test('표: 커밋하는 때와 끝낸 때가 다시 받는 번호를 정한다', async () => {
  const seen = await lab.run(SCENES, 'order');
  const rows = ['during', 'after', 'committed', 'before', 'auto'].map((name) => [String(seen[name].committed ?? '없음'), list(seen[name].again)]);
  assert.deepEqual(rows, book.experimentRows(0).map(([, , ...cells]) => cells));
  assert.deepEqual(['during', 'after', 'committed', 'before'].map((name) => times(seen[name], 3)), [1, 2, 1, 0]);
  assert.equal(times(seen.auto, 0), 2);
  assert.deepEqual([seen.afterKafkajs, seen.autoKafkajs].map(({ committed, again }) => [committed, list(again)]), [[3, '3, 4, 5'], [null, '0, 1, 2, 3, 4, 5']]);
});

test('표: 정상으로 돌아온 핸들러의 실패는 묻힌다', async () => {
  const [thrown, failure] = [await lab.run(SCENES, 'thrown'), await lab.run(SCENES, 'failure')];
  const lost = ({ committed, first, again }) => [String(committed), list(again), first.includes(2) ? '보냄' : '빠짐'];
  const { confluent } = thrown;
  assert.deepEqual([[String(confluent.committed), `${confluent.again}부터`, '계속 다시 시도'], lost(failure['swallows-confluent']), lost(failure['forgets-confluent'])], book.experimentRows(1).map(([, ...cells]) => cells));
  assert.deepEqual(confluent.got, [0, 1, 2, 2, 2]);
  assert.deepEqual(thrown.kafkajs, confluent);
  assert.deepEqual(failure['swallows-kafkajs'], failure['swallows-confluent']);
  assert.deepEqual(failure['forgets-kafkajs'], failure['forgets-confluent']);
});

test('본문: 커밋하지 않아도 이어 읽고, 제대로 닫으면 끝낸 곳까지 커밋한다', async () => {
  const seen = await lab.run(SCENES, 'running');
  for (const client of ['confluent', 'kafkajs']) assert.deepEqual(seen[client], { got: [0, 1, 2, 3, 4], committed: null, closed: 3 });
});

test('본문: Confluent 클라이언트의 커밋은 브로커가 멈춰 있어도 완료로 돌아온다', async () => {
  assert.deepEqual(await lab.run(SCENES, 'unconfirmed'), { confluent: '완료', kafkajs: '기다리는 중' });
});
