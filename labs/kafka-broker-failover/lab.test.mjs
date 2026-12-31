// 원고의 표를 그대로 실행해 견준다. 브로커 셋을 한 대씩 내리고, 답을 잃게 하고, 코디네이터를 끝낸다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('kafka/15-broker-failover');
const labs = [];
const open = async (options) => {
  const lab = await startLab({ name: 'node-kafka-broker-failover', ...options });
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

const THREE = { brokers: 3, memory: 118, heap: 64, appMemory: 150 };
const play = async (...args) => {
  const lab = await open(THREE);
  const seen = await lab.run('kafka-broker-failover/scenes.mjs', ...args);
  close(lab);
  return seen;
};

test('표: 한 대씩 재시작할 때의 발행은 복제 수에서 하한을 뺀 여유가 정한다', async () => {
  const { seen, lost } = await play('rolling');
  const names = { r3m2: '3, 2', r3m1: '3, 1', r2m2: '2, 2', r3m3: '3, 3' };
  const rows = Object.keys(names).map((name) => {
    const sent = seen[name].filter(Boolean).length;
    return [names[name], `3번 중 ${sent}번`, lost[name] ? '있음' : '없음'];
  });
  assert.deepEqual(rows, book.experimentRows(0));
  assert.deepEqual(seen.r2m2, [false, false, true]);
});

test('답을 잃은 뒤 리더가 바뀌어도 멱등 프로듀서의 재시도는 새 리더에서 걸러진다', async () => {
  assert.deepEqual(await play('retry'), { off: { ok: true, kept: 2 }, on: { ok: true, kept: 1 } });
});

test('접속 주소를 한 대만 적으면 그 브로커가 없는 동안 붙지 못한다', async () => {
  assert.deepEqual(await play('bootstrap'), { one: false, three: true });
});

test('표: 코디네이터인 브로커가 사라지면 kafkajs는 그 브로커가 돌아올 때까지 멈춘다', async () => {
  const { groups, after: resumed } = await play('coordinator', 'kill');
  const going = (yes) => (yes ? '이어서 처리' : '멈춤');
  const toRow = (label, { during, again }) => [label, going(during), during ? '이어서 처리' : '다시 처리', again > 0 ? '있음' : '없음'];
  assert.equal(resumed, true);
  assert.deepEqual([toRow('Confluent', groups['confluent-each']), toRow('kafkajs', groups['kafkajs-each'])], book.experimentRows(1));
  Object.values(groups).forEach(({ missing }) => assert.equal(missing, 0));
  assert.match(groups['kafkajs-each'].errors[0], /^Broker \d not found in the cached metadata$/);
});

test('본문: 멈춘 kafkajs 컨슈머를 같은 그룹으로 다시 띄우면 마지막 커밋부터 읽고 커밋한다', async () => {
  assert.deepEqual(await play('restart'), { stopped: true, from: 50, errors: 0 });
});

test('코드: 원고의 명령은 뒤처진 파티션이 없으면 아무것도 내놓지 않는다', async () => {
  const lab = await open({ heap: 96, memory: 190, tools: { memory: 170 }, appMemory: 60 });
  const shown = lab.inTools(`cd /opt/kafka/bin; PATH=$PATH:.; ${book.codeOf('다음 브로커로 넘어가도 되는지 보기').replace('localhost:9092', 'b1:9092')}`);
  close(lab);
  assert.equal(shown.trim(), '');
});
