// 원고의 표와 코드를 그대로 실행해 견준다. 라이브러리를 바꾸는 길과 새 토픽으로 옮기는 길을 센다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('kafka/16-migration');
const SCENES = 'kafka-migration/scenes.mjs';
const yes = (count) => (count > 0 ? '있음' : '없음');
let lab;
before(async () => { lab = await startLab({ name: 'node-kafka-migration', memory: 300, appMemory: 200 }); });
after(() => { const killed = lab.oomKilled(); lab.stop(); assert.deepEqual(killed, []); });

test('표: 컨슈머를 넘기는 방법마다 빠지거나 두 번 처리된 것', async () => {
  const { classic, next } = await lab.run(SCENES, 'mixed');
  const seen = await lab.run(SCENES, 'handover');
  assert.match(classic.errors.new[0], /Inconsistent group protocol/);
  assert.deepEqual([classic.shared, next.shared, next.finished], [false, true, true]);
  assert.ok(next.receivedByNew > 0);
  const row = (how, state, missing, twice) => [how, state, yes(missing), yes(twice)];
  const rows = [
    row('같은 그룹에 한 대씩, 기본 방식', '가입 거절', classic.missing, classic.extraDuring),
    row('같은 그룹에 한 대씩, 새 리밸런스 방식', '나눠 맡음', next.finished ? next.missing : 1, next.extra),
    row('같은 그룹, 모두 끄고 켬', '이어서 읽음', seen.restart.missing, seen.restart.twice),
    row('새 그룹, 시작점을 안 정함', '붙은 뒤부터 읽음', seen.latest.missing, seen.latest.twice),
    row('새 그룹, 기록의 키가 그룹 이름', '처음부터 읽음', seen.groupKey.missing, seen.groupKey.twice),
    row('새 그룹, 기록의 키가 맡은 일', '처음부터 읽음', seen.jobKey.missing, seen.jobKey.twice),
  ];
  assert.deepEqual(rows, book.experimentRows(0));
});

test('표: 끝 번호까지 커밋한 뒤 처음부터 읽어야 순서도 지키고 빠지지도 않는다', async () => {
  const seen = await lab.run(SCENES, 'topic');
  const rows = [
    ['바로, 두 토픽을 함께', '처음부터', seen.together],
    ['랙이 0일 때, 옛 프로듀서가 남음', '처음부터', seen.lagOnly],
    ['끝 번호까지 커밋한 뒤, 두 토픽에 섞어 씀', '처음부터', seen.split],
    ['끝 번호까지 커밋한 뒤', '안 정함', seen.latest],
    ['끝 번호까지 커밋한 뒤', '처음부터', seen.fixed],
  ].map(([when, from, { back, missing }]) => [when, from, yes(back), yes(missing)]);
  assert.deepEqual(rows, book.experimentRows(1));
});

test('kafkajs 컨슈머는 gzip이 아닌 압축을 읽지 못한다', async () => {
  const { gzip, snappy, lz4, zstd, ...rest } = await lab.run(SCENES, 'codecs');
  assert.deepEqual([gzip, snappy, lz4, zstd], ['읽음', ...Array(3).fill('KafkaJSNotImplemented')]);
  Object.values(rest).forEach((count) => assert.equal(count, 1));
});

test('코드: 네이티브 설정에 파티셔너를 적으면 kafkajs와 같은 자리로 가고, 새 컨슈머는 원고대로 들어간다', async () => {
  const { same, plain, read } = await lab.run(SCENES, 'manuscript');
  assert.equal(same, 100);
  assert.ok(plain < 100);
  assert.equal(read, true);
});

test('코드: 원고의 명령은 파티션마다 끝 번호를 보인다', async () => {
  const tools = await startLab({ name: 'node-kafka-migration-tools', heap: 96, memory: 190, tools: { memory: 170 }, appMemory: 60 });
  const inBin = (command) => tools.inTools(`cd /opt/kafka/bin; PATH=$PATH:.; ${command.replace('localhost:9092', 'b1:9092')}`);
  inBin('kafka-topics.sh --bootstrap-server b1:9092 --create --topic order-events --partitions 2');
  const shown = inBin(book.codeOf('파티션마다 끝 번호 적어 두기'));
  tools.stop();
  assert.deepEqual(shown.trim().split('\n').sort(), ['order-events:0:0', 'order-events:1:0']);
});
