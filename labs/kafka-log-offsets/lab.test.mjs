// 원고의 표, 컨슈머 코드, 명령을 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-log-offsets/scenes.mjs';
const book = openChapter('kafka/01-log-offsets');
const settings = { 'log.retention.check.interval.ms': 1000, 'log.initial.task.delay.ms': 1000 };
let lab;
before(async () => {
  lab = await startLab({ name: 'node-kafka-log-offsets', memory: 170, heap: 96, appMemory: 160, tools: { memory: 180 }, settings });
});
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});

test('표: 커밋한 위치와 설정이 시작점을 정한다', async () => {
  const { kept, trimmed } = await lab.run(SCENES, 'prepare');
  assert.deepEqual(kept, { at: 3, range: { low: 0, high: 5 } });
  assert.deepEqual(trimmed, { at: [3, 3], range: { low: 4, high: 5 } });
  const move = book.codeOf('커밋한 위치를 새 그룹에 옮겨 적기').replaceAll('localhost:9092', 'b1:9092');
  const moved = lab.inTools(`cd /tmp; PATH=/opt/kafka/bin:$PATH\n${move}`);
  assert.match(moved, /order-events,0,3/);
  const { got, left } = await lab.run(SCENES, 'attach');
  assert.equal(left, 6);
  const none = '없음';
  const rows = [['읽던 그룹', kept.at, got.reading], ['새 그룹, 기본값', none, got.fresh], ['새 그룹, 처음부터', none, got.freshEarliest], ['이름을 바꿈, 기본값', none, got.renamed],
    ['이름을 바꾸고 위치를 옮김', kept.at, got.moved], ['앞이 지워짐, 기본값', trimmed.at[0], got.trimmed], ['앞이 지워짐, 처음부터', trimmed.at[1], got.trimmedEarliest]];
  assert.deepEqual(rows.map(([name, at, list]) => [name, String(at), list.join(', ')]), book.experimentRows(0));
  assert.deepEqual([got.kafkajs, got.kafkajsEarliest], [got.fresh, got.freshEarliest]);
  const steps = lab.tool('kafka-get-offsets', ['--topic', 'trimmed', '--time', 'earliest']);
  assert.match(steps, /trimmed:0:4/);
  assert.match(lab.tool('kafka-consumer-groups', ['--describe', '--group', 'settlement-v2']), /CURRENT-OFFSET\s+LOG-END-OFFSET/);
});

test('본문: 이름이 다른 두 그룹은 함께 처리하고, error로 두면 받지 않고 알린다', async () => {
  const [together, strict] = [await lab.run(SCENES, 'together'), await lab.run(SCENES, 'strict')];
  assert.deepEqual(together, { old: ['0', '1'], fresh: ['0', '1'] });
  assert.deepEqual(strict.got, []);
  console.log(strict.errors[0]);
  assert.ok(strict.errors.some((message) => /no previously committed offset|No offset|auto\.offset\.reset/i.test(message)), strict.errors.join('\n'));
});

test('본문: 이미 커밋한 그룹은 설정을 바꿔도 그대로이고, 위치를 되돌려야 지난 것을 받는다', async () => {
  assert.deepEqual(await lab.run(SCENES, 'late'), { first: ['2'], changed: [] });
  lab.tool('kafka-consumer-groups', ['--group', 'late', '--topic', 'late', '--reset-offsets', '--to-earliest', '--execute']);
  assert.deepEqual(await lab.run(SCENES, 'rewound'), ['0', '1', '2']);
});

test('본문: 커밋이 없는 그룹의 위치를 옮기면 로그 끝이, 로그 시작보다 작으면 로그 시작이 적힌다', () => {
  const move = (args) => lab.tool('kafka-consumer-groups', [...args, '--topic', 'trimmed', '--reset-offsets', '--dry-run']);
  assert.match(move(['--group', 'nobody', '--to-current']), /trimmed\s+0\s+6/);
  assert.match(move(['--group', 'nobody', '--to-offset', '1']), /trimmed\s+0\s+4/);
});

test('표: 세그먼트의 가장 늦은 메시지가 보존 기간을 넘겨야 지워진다', async () => {
  const { left, ahead } = await lab.run(SCENES, 'retention');
  const cell = (list) => list.join(', ') || '없음';
  const rows = Object.values(left).map((topic) => [cell(topic.put), cell(topic.left)]);
  assert.deepEqual(rows, book.experimentRows(1).map(([, ...cells]) => cells));
  assert.equal(ahead, 'ERR_INVALID_TIMESTAMP');
});
