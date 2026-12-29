// 원고의 표와 코드, 명령을 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-replay/scenes.mjs';
const book = openChapter('kafka/13-replay');
const withLab = async (options, work) => {
  const lab = await startLab({ name: 'node-kafka-replay', memory: 170, heap: 96, settings: { 'group.min.session.timeout.ms': 1000 }, ...options });
  try {
    await work(lab);
    assert.deepEqual(lab.oomKilled(), []);
  } finally {
    lab.stop();
  }
};

test('표: 새 그룹과 새 테이블만 금액을 고치고, 메일과 화면을 그대로 둔다', () => withLab({ appMemory: 200, db: { memory: 100 } }, async (lab) => {
  const { same, recorded, fresh, sharedRows } = await lab.run(SCENES, 'replay');
  const rowOf = ({ amounts, mails, back }) => [
    amounts.every((amount) => amount === 9000) ? '고쳐짐' : '틀린 채', mails ? '다시 나감' : '안 나감', back ? '과거로 돌아감' : '그대로',
  ];
  assert.deepEqual([same, recorded, fresh].map(rowOf), book.experimentRows(0).map(([, ...cells]) => cells));
  assert.equal(same.mails, 9);
  assert.equal(sharedRows, 0);
  assert.deepEqual(fresh.shown, [900001, 900002, 900003, 900004, 900005]);
}));

test('명령: 도는 그룹은 거절되고, 멈춘 뒤에는 UTC로 읽은 시각부터 시작한다', () => withLab({ appMemory: 160, tools: { memory: 170 } }, async (lab) => {
  const command = (time, how) => book.codeOf('그룹의 위치를 시각으로 되돌리기').replaceAll('\\\n', ' ').replace('localhost:9092', 'b1:9092').replace('2026-12-01T00:00:00.000', time).replace('--dry-run', how);
  // 도구가 도는 컴퓨터의 시간대가 서울이어도 같은지 본다.
  const run = (time, how) => {
    try {
      return execFileSync('docker', ['exec', '-e', 'TZ=Asia/Seoul', lab.tools, 'sh', '-c', `/opt/kafka/bin/${command(time, how)} 2>&1`], { encoding: 'utf8', timeout: 60_000 });
    } catch (error) {
      return error.stdout;
    }
  };
  const holding = lab.run(SCENES, 'seed', 14_000);
  await sleep(6000);
  const refused = run('2026-11-30T15:00:00.000', '--execute');
  assert.match(refused, /inactive/);
  assert.equal((await holding).committed, 3);

  const startOf = (output) => Number(output.match(/order-events\s+0\s+(\d+)/)[1]);
  assert.equal(startOf(run('2026-12-01T00:00:00.000', '--dry-run')), 2);
  assert.equal(startOf(run('2026-11-30T15:00:00.000', '--dry-run')), 1);
  assert.equal(startOf(run('2026-11-30T15:00:00.000', '--execute')), 1);
}));
