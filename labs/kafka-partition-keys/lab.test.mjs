// 원고의 표, 프로듀서 코드, 명령을 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-partition-keys/scenes.mjs';
const book = openChapter('kafka/02-partition-keys');
let lab;
before(async () => {
  lab = await startLab({ name: 'node-kafka-partition-keys', memory: 170, heap: 96, appMemory: 160, tools: { memory: 180 } });
});
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});

const writeByJava = (keys, size) => lab.inTools(`printf '%s\\n' ${keys.map((key) => `${key}:v`).join(' ')} | /opt/kafka/bin/kafka-console-producer.sh --bootstrap-server b1:9092 --topic keys-java-${size} --reader-property parse.key=true --reader-property key.separator=:`);

test('표: 설정과 클라이언트마다 Java와 같은 파티션으로 간 키', async () => {
  const { keys } = await lab.run(SCENES, 'topics');
  [6, 12].forEach((size) => writeByJava(keys, size));
  const { written, same, moved, jumps, example } = await lab.run(SCENES, 'partitioners');
  assert.ok(Object.values(written).every((count) => count === 100), JSON.stringify(written));
  const names = { block: 'Confluent, kafkaJS 블록에 값 있음', native: 'Confluent, 네이티브 설정만', nativeSet: 'Confluent, partitioner를 직접 정함', kafkajs: 'kafkajs 기본', kafkajsLegacy: 'kafkajs LegacyPartitioner' };
  assert.deepEqual(Object.entries(names).map(([id, name]) => [name, ...same[id].map(String)]), book.experimentRows(1));
  assert.ok(book.text.includes(`**${moved}개의 자리가 바뀌었습니다.**`));
  assert.deepEqual(jumps, [0, 6]);
  assert.deepEqual(example[0], ['order-900001', 3, 9]);
});

test('표: 사이에 파티션을 늘리면 처리한 순서가 뒤집힌다', async () => {
  const seen = await lab.run(SCENES, 'order');
  const row = (name, { done, screen }) => {
    const at = (value) => done.find((d) => d.value === value).partition;
    return [name, `${at('주문 생성')}, ${at('결제 완료')}`, done.map((d) => d.value).join(' → '), screen];
  };
  assert.deepEqual([row('6개 그대로', seen.same), row('사이에 12개로 늘림', seen.grown)], book.experimentRows(0));
});

test('본문: 옛 파티션을 다 읽기 전에 화면을 맞추면 다시 덮인다', async () => {
  assert.deepEqual(await lab.run(SCENES, 'repair'), { early: '주문 생성', late: '결제 완료' });
});

test('본문: 옛 프로듀서는 옛 자리에 쓰고, 끝에서 시작하는 그룹은 새 파티션의 처음을 놓친다', async () => {
  const { stayed, moved, gotFresh, total } = await lab.run(SCENES, 'stale');
  assert.equal(stayed, total);
  assert.ok(moved > 0 && gotFresh < total, `${moved} ${gotFresh}/${total}`);
});

test('원고의 코드와 명령: 놓인 파티션과 오프셋이 보인다', async () => {
  const [record] = await lab.run(SCENES, 'manuscript');
  assert.deepEqual([record.key, record.partition, JSON.parse(record.value).status], ['order-900001', 3, '주문 생성']);
  const command = book.codeOf('한 주문의 메시지가 놓인 곳 보기').replaceAll('localhost:9092', 'b1:9092');
  assert.match(lab.inTools(`PATH=/opt/kafka/bin:$PATH\n${command}`), /Partition:3\tOffset:0\torder-900001/);
});
