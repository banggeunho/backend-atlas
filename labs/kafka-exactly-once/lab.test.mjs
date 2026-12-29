// 원고의 표와 코드를 그대로 실행해 견준다. 정산 토픽의 메시지와 DB의 행을 센다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-exactly-once/scenes.mjs';
const book = openChapter('kafka/11-exactly-once');
const TIMEOUT = 8000;
let lab;
before(async () => {
  lab = await startLab({
    name: 'node-kafka-exactly-once', memory: 170, heap: 96, appMemory: 215, db: { memory: 100 },
    settings: { 'group.min.session.timeout.ms': 1000, 'transaction.abort.timed.out.transaction.cleanup.interval.ms': 500 },
  });
});
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});

test('표: 어디서 죽어도 토픽은 한 건이지만 DB는 두 줄이 된다', async () => {
  const seen = await lab.run(SCENES, 'die');
  const rows = ['db', 'sent', 'offsets', 'committed'].map((stop) => [`${seen[stop].committed}건`, `${seen[stop].rows}줄`]);
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...cells]) => cells));
  assert.equal(seen.sent.all, 2);
  assert.equal((await lab.run(SCENES, 'plain')).committed, 2);
});

test('표: 트랜잭션을 연 채 죽으면 뒤의 메시지가 제한 시간까지 기다린다', async () => {
  const { term, kill, again } = await lab.run(SCENES, 'open');
  const [soon, late, restarted] = book.experimentRows(1).map((row) => row.at(-1));
  const when = ({ took }) => (took < 1500 ? soon : took > TIMEOUT * 0.6 ? late : restarted);
  assert.deepEqual([when(term), when(kill)], [soon, late]);
  assert.ok(again.took < kill.took - 1500, `${again.took} ${kill.took}`);
  assert.deepEqual(kill.early, { confluent: 0, kafkajs: 0, all: 2 });
  assert.deepEqual([kill.seen.confluent, kill.seen.kafkajs], [['뒤의 메시지'], ['뒤의 메시지']]);
});

test('본문: 취소한 뒤 오류를 던져야 그 주문을 다시 받고, 확정의 응답을 잃어도 확정은 남는다', async () => {
  const { thrown, swallowed } = await lab.run(SCENES, 'cancel');
  assert.deepEqual([thrown.got, thrown.out], [[0, 0, 1], ['합계 900001', '합계 900002']]);
  assert.deepEqual([swallowed.got, swallowed.out], [[0, 1], ['합계 900002']]);
  const { dropped, ...left } = await lab.run(SCENES, 'lostAnswer');
  assert.ok(dropped > 0);
  assert.deepEqual(left, { committed: 1, again: [], last: 1, rows: 1 });
});

test('본문: 옛 주인과 밀려난 프로듀서의 확정은 거절되고, 확정 표시가 번호를 차지한다', async () => {
  const { failed, committed } = await lab.run(SCENES, 'zombie');
  assert.equal(failed.type, 'ERR_UNKNOWN_MEMBER_ID');
  assert.equal(committed, 1);
  const seen = await lab.run(SCENES, 'fence');
  assert.equal(seen.rejected.type, 'ERR__FENCED');
  assert.deepEqual(seen.offsets, [[2, '가'], [4, '나'], [6, '다']]);
  assert.deepEqual([seen.end, seen.committed], [8, 7]);
});
