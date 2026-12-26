import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidates, emptyReason, newTarget, recordCheck } from './targets.mjs';

const RULE = { healthy: 3, unhealthy: 2 };
const target = (state) => ({ ...newTarget({}), state });
const after = (state, results) => results.reduce((t, ok) => recordCheck(t, ok, RULE), target(state)).state;

test('새 대상은 한 번 성공하면 정상이 된다', () => {
  assert.equal(after('initial', [true]), 'healthy');
});

test('새 대상도 연속으로 실패하면 비정상이 되고, 그 뒤에는 연속 성공이 필요하다', () => {
  assert.equal(after('initial', [false]), 'initial');
  assert.equal(after('initial', [false, false]), 'unhealthy');
  assert.equal(after('initial', [false, false, true]), 'unhealthy');
});

test('정상 대상은 연속 실패 횟수를 채워야 비정상이 된다', () => {
  assert.equal(after('healthy', [false]), 'healthy');
  assert.equal(after('healthy', [false, true, false]), 'healthy');
  assert.equal(after('healthy', [false, false]), 'unhealthy');
});

test('비정상 대상은 연속 성공 횟수를 채워야 돌아온다', () => {
  assert.equal(after('unhealthy', [true, true]), 'unhealthy');
  assert.equal(after('unhealthy', [true, true, true]), 'healthy');
});

test('등록 취소 중인 대상은 헬스 체크로 되돌아오지 않는다', () => {
  assert.equal(after('draining', [true, true, true]), 'draining');
});

test('정상 대상이 있으면 정상 대상에만 보낸다', () => {
  assert.deepEqual(candidates([target('healthy'), target('unhealthy'), target('initial')]).map((t) => t.state), ['healthy']);
});

test('모두 비정상이면 비정상 대상 전부에 보낸다', () => {
  assert.equal(candidates([target('unhealthy'), target('unhealthy')]).length, 2);
});

test('등록 취소 중인 대상만 남으면 보낼 곳이 없다', () => {
  assert.equal(candidates([target('draining')]).length, 0);
});

test('보낼 곳이 없는 이유를 대상의 상태로 나눈다', () => {
  assert.equal(emptyReason([]), '등록된 대상 없음');
  assert.equal(emptyReason([target('draining')]), '등록 취소 중만 있음');
  assert.equal(emptyReason([target('draining'), target('initial')]), '첫 확인 전');
});
