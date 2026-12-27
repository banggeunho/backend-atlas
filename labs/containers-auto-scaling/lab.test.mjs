import assert from 'node:assert/strict';
import test from 'node:test';
import { ceilings, deployConnections, estimateTasks, serve, steadyDuringDeploy } from './model.mjs';
import { ARRIVALS, LIMITS, RAISED, TARGET_PER_MINUTE } from './story.mjs';

const pick = (result, ...keys) => keys.map((key) => result[key]);

test('연결을 다 쓰면 요청이 늘어도 CPU 사용률은 30%에서 멈춘다', () => {
  const rows = ARRIVALS.map((arrival) => pick(serve({ arrival, tasks: 2 }), 'done', 'cpu', 'perTaskMinute'));
  assert.deepEqual(rows, [[60, 18, 1800], [100, 30, 3000], [100, 30, 5400], [100, 30, 9000]]);
});

test('1초에 400건이면 여섯 개부터는 태스크를 늘려도 더 끝내지 못한다', () => {
  const rows = [4, 6, 8, 12].map((tasks) => pick(serve({ arrival: 400, tasks }), 'done', 'waiting', 'cpu', 'connections'));
  assert.deepEqual(rows, [[200, 200, 30, 20], [300, 100, 30, 30], [300, 100, 23, 40], [300, 100, 15, 60]]);
});

test('1초에 250건이면 네 개로는 모자라고 여덟 개면 모두 끝낸다', () => {
  assert.deepEqual([4, 8].map((tasks) => pick(serve({ arrival: 250, tasks }), 'done', 'perTaskMinute')), [[200, 3750], [250, 1875]]);
});

test('목표값 2,000건으로 어림하면 180건에는 5.4개, 250건에는 7.5개가 필요하다', () => {
  const estimate = (arrival) => estimateTasks({ running: 2, perTaskMinute: serve({ arrival, tasks: 2 }).perTaskMinute, target: TARGET_PER_MINUTE });
  assert.deepEqual([180, 250].map(estimate), [5.4, 7.5]);
});

test('계산만 하는 서버는 태스크를 두 배로 늘리면 CPU 사용률이 절반이 된다', () => {
  const server = { cpuMs: 6, holdMs: 0.001, pool: 5, vcpu: 1 };
  assert.deepEqual([2, 4].map((tasks) => serve({ arrival: 200, tasks, server }).cpu), [60, 30]);
});

test('한도마다 띄울 수 있는 태스크 수', () => {
  assert.deepEqual(ceilings(LIMITS), { vcpu: 4, ip: 20, connections: 12 });
  assert.deepEqual(ceilings(RAISED), { vcpu: 18, ip: 20, connections: 12 });
});

test('배포 중에도 넘지 않는 평소 태스크 수', () => {
  assert.deepEqual([4, 18, 20, 12].map((c) => steadyDuringDeploy(c, 200)), [2, 9, 10, 6]);
});

test('최대 비율을 150%로 낮춰도 빠지는 태스크가 하나 겹치면 남은 연결 60개를 넘는다', () => {
  const connections = (leaving) => deployConnections({ tasks: 8, maximumPercent: 150, leaving });
  assert.deepEqual([connections(0), connections(1)], [60, 65]);
});

test('다섯 개일 때 배포하면 옛것과 새것이 모두 연결을 쥐어도 열 개가 남는다', () => {
  const room = LIMITS.dbConnections - LIMITS.otherConnections;
  assert.equal(room - deployConnections({ tasks: 5, maximumPercent: 200 }), 10);
});
