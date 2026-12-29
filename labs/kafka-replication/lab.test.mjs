// 원고의 표를 그대로 실행해 견준다. 팔로워 둘을 떼어 ISR을 하나로 줄이고 리더를 강제로 끝낸다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('kafka/03-replication');
const labs = [];
const open = async (options) => {
  const lab = await startLab({ name: 'node-kafka-replication', ...options });
  labs.push(lab);
  return lab;
};
const close = (lab) => {
  const killed = lab.oomKilled();
  lab.stop();
  labs.splice(labs.indexOf(lab), 1);
  assert.deepEqual(killed, []);
};
after(() => labs.forEach((lab) => lab.stop()));

const ROWS = { unclean: 'all, 1, 켬', clean: 'all, 1, 끔', strict: 'all, 2, 끔', weak: '1, 2, 끔' };
const BEHIND = { unclean: '뒤처진 쪽이 리더', clean: '리더 없이 멈춤' };
const fate = (seen, name) => {
  if (seen.final[name].includes('c')) return '남음';
  return seen.c[name] ? '사라짐' : '토픽에 없음';
};
const toRow = (seen, name) => [ROWS[name], seen.c[name] ? '성공' : '실패', BEHIND[name] ?? '다른 쪽이 리더', fate(seen, name)];

test('표: 성공한 메시지가 남는지는 acks, 하한, 강제 선출이 함께 정한다', async () => {
  const lab = await open({ brokers: 3, heap: 64, memory: 106, appMemory: 104, controller: { memory: 90 }, settings: { 'replica.lag.time.max.ms': 4000 } });
  const seen = await lab.run('kafka-replication/scenes.mjs', 'outage');
  close(lab);
  assert.deepEqual(Object.keys(ROWS).map((name) => toRow(seen, name)), book.experimentRows(0));
  const leaderless = Object.keys(seen.after).filter((name) => seen.after[name].leader === -1);
  assert.deepEqual(leaderless, ['clean', 'raised']);
  // 새 리더가 정해진 토픽은 다시 쓸 수 있고, 리더가 없는 토픽은 쓸 수 없다.
  assert.deepEqual(Object.keys(seen.d).filter((name) => !seen.d[name]), leaderless);
  assert.equal(seen.refusal, 'NOT_ENOUGH_REPLICAS');
  // acks=1의 성공은 리더가 살아 있을 때도 읽히지 않는다.
  assert.deepEqual(seen.readable.weak, ['a']);
  // 하한을 올린 뒤의 쓰기는 거절되고, 올리기 전에 성공한 것은 옛 리더에만 있다.
  assert.equal(seen.raised, false);
  assert.deepEqual(seen.final.raised, ['a', 'c']);
});

test('코드: 원고의 명령으로 토픽을 만들고 상태를 본다', async () => {
  const lab = await open({ heap: 96, memory: 190, tools: { memory: 170 }, appMemory: 60 });
  const run = (title) => lab.inTools(`cd /opt/kafka/bin; PATH=$PATH:.; ${book.codeOf(title).replace('localhost:9092', 'b1:9092').replace('--replication-factor 3', '--replication-factor 1')}`);
  run('복제 수와 하한을 적어 토픽 만들기');
  const shown = run('파티션의 리더와 ISR 보기');
  close(lab);
  assert.match(shown, /PartitionCount: 12/);
  assert.match(shown, /min\.insync\.replicas=2/);
  assert.match(shown, /unclean\.leader\.election\.enable=false/);
  assert.match(shown, /Leader: 1\s+Replicas: 1\s+Isr: 1/);
});
