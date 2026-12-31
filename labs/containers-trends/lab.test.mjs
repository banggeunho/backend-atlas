import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { compareAfterMove, runAfterUnrelatedMove } from './actions.mjs';
import { deferredOutcome, deploy, finishedAt } from './early-success.mjs';
import { AWS_TEST, compare } from './scaling.mjs';

describe('배포를 일찍 끝내는 조건', () => {
  const results = [...Array(5).fill('ok'), ...Array(5).fill('fail')];
  test('50%면 절반이 정상일 때 끝나 뒤의 실패를 세지 않는다', () => {
    const { status, failures } = deploy({ desired: 10, healthyPercent: 50, results });
    assert.deepEqual({ status, failures }, { status: 'SUCCESSFUL', failures: 0 });
  });
  test('100%면 다섯 번 연속 실패해 되돌린다', () => {
    const { status, failures } = deploy({ desired: 10, healthyPercent: 100, results });
    assert.deepEqual({ status, failures }, { status: 'ROLLED_BACK', failures: 5 });
  });
  test('100%에 정리를 미루면 모두 정상일 때만 2분에 끝난다', () => {
    assert.deepEqual(deferredOutcome(100, Array(10).fill('ok')), { status: 'SUCCESSFUL', minutes: 2 });
    assert.deepEqual(deferredOutcome(100, results), { status: 'ROLLED_BACK', minutes: null });
    assert.deepEqual(deferredOutcome(100, results.slice(0, 9)), { status: 'IN_PROGRESS', minutes: null });
  });
  test('필요한 정상 태스크 수는 올림한다', () => assert.equal(deploy({ desired: 3, healthyPercent: 50, results: [] }).needed, 2));
  test('배포 시간을 줄인 것은 비율이 아니라 정리를 미룬 설정이다', () =>
    assert.deepEqual([50, 100].map((healthyPercent) => ['BLOCKING', 'DEFERRED'].map((cleanup) => finishedAt({ healthyPercent, cleanup }))), [[12, 2], [12, 2]]));
  test('몇 개가 늦게 뜨는 서비스에서는 비율을 낮춰도 빨라진다', () => {
    const ready = [...Array(8).fill(2), 20, 20];
    assert.deepEqual([80, 100].map((healthyPercent) => finishedAt({ ready, healthyPercent, cleanup: 'DEFERRED' })), [2, 20]);
  });
  test('정상 태스크가 나오면 실패 횟수가 0으로 돌아간다', () => {
    const mixed = [...Array(4).fill('fail'), 'ok', ...Array(4).fill('fail')];
    const { status, failures } = deploy({ desired: 10, healthyPercent: 100, results: mixed });
    assert.deepEqual({ status, failures }, { status: 'IN_PROGRESS', failures: 4 });
  });
});

describe('20초 지표', () => {
  test('AWS 시험에서 확장 결정부터 태스크를 준비할 때까지는 두 경우 모두 23초다', () =>
    assert.deepEqual([AWS_TEST.before, AWS_TEST.after].map((t) => t.total - t.trigger), [23, 23]));
  test('태스크를 23초 만에 준비할 때', () =>
    assert.deepEqual(compare(23), { before: { seconds: 386, requests: 38600 }, after: { seconds: 109, requests: 10900 }, savedPercent: 72 }));
  test('태스크를 120초 만에 준비할 때', () =>
    assert.deepEqual(compare(120), { before: { seconds: 483, requests: 48300 }, after: { seconds: 206, requests: 20600 }, savedPercent: 57 }));
});

test('태그를 옮기면 lockfile만 안쪽 액션까지 그대로 실행한다', () =>
  assert.deepEqual(compareAfterMove(), {
    tag: { direct: 'changed', nested: 'changed' },
    commit: { direct: 'reviewed', nested: 'changed' },
    lock: { direct: 'reviewed', nested: 'reviewed' },
  }));

test('태그가 적힌 커밋과 이어지지 않는 곳으로 옮겨지면 lockfile을 쓴 실행은 실패한다', () =>
  assert.throws(runAfterUnrelatedMove, /is-ancestor/));
