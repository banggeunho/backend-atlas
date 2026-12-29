// 원고의 표와 코드를 그대로 실행해 견준다. 처리한 수는 첫 줄을 1로 본 배수로 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-consumer-lag/scenes.mjs';
const book = openChapter('kafka/09-consumer-lag');
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
let lab;
before(async () => { lab = await startLab({ name: 'node-kafka-consumer-lag', memory: 180, heap: 96, appMemory: 325, settings: { 'group.min.session.timeout.ms': 1000 } }); });
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});

test('표: 컨슈머는 파티션 수까지만 일하고, 안에서 함께 처리하면 빨라진다', async () => {
  const { three, six, together } = await lab.run(SCENES, 'rate');
  const working = ({ each }) => `${each.filter(Boolean).length}대`;
  const times = ({ total }) => Math.round(total / three.total);
  assert.deepEqual([[working(three), '1배'], [working(six), `${times(six)}배`], [working(together), `약 ${times(together)}배`]], cells(0));
});

test('코드와 표: 이어서 끝난 곳까지만 커밋하고, 키 하나는 파티션을 늘려도 나뉘지 않는다', async () => {
  const stuck = await lab.run(SCENES, 'stuck');
  const skew = await lab.run(SCENES, 'skew');
  assert.equal(stuck.committed, 3);
  assert.equal(stuck.left, 40);
  assert.ok(!stuck.finished.includes(3));
  assert.ok(stuck.twice.length > 0);

  const biggest = [skew.six, skew.twelve].map(({ sizes }) => Math.max(...sizes));
  assert.deepEqual(biggest.map((n) => `${n.toLocaleString('en-US')}건`), cells(1).map(([size]) => size));
  const behind = [skew.six, skew.twelve].map(({ sizes, lag, owners }, i) => {
    assert.equal(lag.indexOf(Math.max(...lag)), sizes.indexOf(biggest[i]));
    assert.equal(new Set(owners).size, 6);
    return new Set(owners.filter((_, partition) => lag[partition] > 0)).size;
  });
  assert.deepEqual(behind.map((n) => `6대 중 ${n}대`), cells(1).map(([, where]) => where));
});

test('코드: 한 건이 실패하면 새로 시작하지 않고, 시작한 것이 끝난 뒤에 오류를 던진다', async () => {
  const [calls, finished, resolved] = [[], [], []];
  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const sendMail = async ({ offset }) => {
    calls.push(offset);
    await wait(offset === '0' ? 5 : 30);
    if (offset === '0') throw new Error('메일 서비스 오류');
    finished.push(offset);
  };
  let handler;
  await book.evaluate('이어서 끝난 곳까지만 표시하는 핸들러', { consumer: { run: async ({ eachBatch }) => { handler = eachBatch; } }, WIDTH: 2, sendMail });
  const messages = ['0', '1', '2', '3', '4', '5'].map((offset) => ({ offset }));
  await assert.rejects(handler({ batch: { messages, partition: 0 }, resolveOffset: (offset) => resolved.push(offset) }), /메일 서비스 오류/);
  assert.deepEqual([calls, finished, resolved], [['0', '1'], ['1'], []]);
  await wait(60);
  assert.deepEqual(calls, ['0', '1']);
});

test('코드: 약속을 돌려주기 전에 던지거나 빈 값으로 거절해도 실패로 본다', async () => {
  const failures = { thrown: () => { throw new Error('주소 없음'); }, empty: () => Promise.reject(null) };
  const callsWith = async (fail) => {
    const calls = [];
    let handler;
    const sendMail = ({ offset }) => { calls.push(offset); return offset === '0' ? fail() : Promise.resolve(); };
    await book.evaluate('이어서 끝난 곳까지만 표시하는 핸들러', { consumer: { run: async ({ eachBatch }) => { handler = eachBatch; } }, WIDTH: 1, sendMail });
    await assert.rejects(async () => handler({ batch: { messages: [{ offset: '0' }, { offset: '1' }], partition: 0 }, resolveOffset: () => assert.fail('커밋하면 안 됨') }), () => true);
    return calls;
  };
  assert.deepEqual(await callsWith(failures.thrown), ['0']);
  assert.deepEqual(await callsWith(failures.empty), ['0']);
});
