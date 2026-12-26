import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, withoutShell, withShell } from './resize.mjs';
import { countZombies, parseStat } from './tasks.mjs';

test('프로세스 이름에 괄호와 공백이 있어도 상태와 부모를 읽는다', () => {
  assert.deepEqual(parseStat('12 (a) b) Z 1 7'), { state: 'Z', parent: 1 });
});

test('좀비만 센다', () => {
  assert.equal(countZombies([{ state: 'Z' }, { state: 'S' }, { state: 'Z' }]), 2);
});

test('제때 끝난 변환은 성공한다', async () => {
  await withShell(0.01);
  await withoutShell(0.01);
});

for (const [name, run] of Object.entries({ withShell, withoutShell })) {
  test(`${name}: 시간이 지나면 끝내고 시간 초과로 알린다`, async () => {
    const error = await run(1).then(() => null, (reason) => reason);
    assert.equal(classify(error), 'timeout');
  });
}

test('프로세스를 만들지 못한 두 가지 실패를 알아보고, 모르는 오류는 숨기지 않는다', () => {
  assert.equal(classify({ code: 'EAGAIN' }), 'spawn EAGAIN');
  assert.equal(classify({ code: 2, stderr: '/bin/sh: 1: Cannot fork\n' }), 'Cannot fork');
  assert.equal(classify({ code: 2, stderr: "/bin/sh: can't fork: Resource temporarily unavailable\n" }), 'Cannot fork');
  assert.throws(() => classify(new Error('ENOENT')), /ENOENT/);
  assert.throws(() => classify(Object.assign(new Error('직접 끝냄'), { killed: true, timedOut: false })), /직접 끝냄/);
});
