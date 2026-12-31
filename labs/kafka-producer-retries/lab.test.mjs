// 원고의 표를 그대로 실행해 견준다. 프로듀서와 브로커 사이에서 요청이나 응답을 한 번 버린다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-producer-retries/scenes.mjs';
const book = openChapter('kafka/04-producer-retries');
let lab;
before(async () => { lab = await startLab({ name: 'node-kafka-producer-retries', memory: 190, heap: 96, appMemory: 250 }); });
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});
const NAMES = { 주문생성: '생성', 결제완료: '결제' };
const line = ({ log }) => log.map((value) => NAMES[value]).join(', ');
const succeeded = (seen) => Object.values(seen).every(({ ok }) => ok.every(Boolean));

test('표: 응답을 잃으면 두 건, 요청을 잃으면 순서가 뒤집힌다', async () => {
  const [duplicate, reorder] = [await lab.run(SCENES, 'duplicate'), await lab.run(SCENES, 'reorder')];
  assert.ok(succeeded(duplicate) && succeeded(reorder));
  const rows = ['confluent-off', 'confluent-on', 'kafkajs-off', 'kafkajs-on'].map((name) => [line(duplicate[name]), line(reorder[name])]);
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...cells]) => cells));
});

test('표: kafkajs는 멱등을 켜고 겹쳐 보내면 뒤 메시지를 잃는다', async () => {
  const [lost, turns, single] = [await lab.run(SCENES, 'overwritten'), await lab.run(SCENES, 'turns'), await lab.run(SCENES, 'single')];
  assert.ok(succeeded(lost) && succeeded(turns));
  const rows = [lost['confluent-off'], lost['confluent-on'], lost['kafkajs-on'], turns['kafkajs-on']].map(line);
  assert.deepEqual(rows, book.experimentRows(1).map(([, , cell]) => cell));
  assert.equal(line(turns['kafkajs-off']), '생성, 생성, 결제');
  assert.deepEqual([single.confluent, single.kafkajsRequest, single.kafkajsResponse].map(line), ['생성, 결제', '결제, 생성', '생성, 생성']);
});

test('본문: 애플리케이션이 다시 보낸 것은 멱등 프로듀서가 가리지 못한다', async () => {
  const seen = await lab.run(SCENES, 'resend');
  assert.deepEqual([seen.first, seen.left.length, seen.again, seen.both.length, seen.restarted.length], [false, 1, true, 2, 3]);
});

test('본문: 기다리지 않고 끝난 프로세스의 메시지는 남지 않는다', async () => {
  assert.deepEqual(await lab.run(SCENES, 'exit'), { no: [], await: ['결제완료'] });
});

test('코드: 원고의 프로듀서는 멱등을 켜고 보낸다', async () => {
  assert.deepEqual(await lab.run(SCENES, 'manuscript'), [['900001', '주문 생성'], ['900001', '결제 완료']]);
});
