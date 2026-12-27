import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { discount as after } from './coupon.after.mjs';
import { discount as before } from './coupon.before.mjs';
import { timeline, waitSingle } from './overlap.mjs';
import { createRegistry, digestOf } from './registry.mjs';
import { ROLL, RUNS } from './story.mjs';

const scope = (name) => timeline({ runs: RUNS, roll: ROLL, scope: name });

test('겹친 배포에서는 나중에 끝난 빌드가 남는다', () => {
  assert.deepEqual(scope('none'), {
    updates: [{ commit: 'b', update: 5 }, { commit: 'a', update: 8 }], final: 'a', done: 13,
  });
});

test('배포 작업만 세우면 순서는 그대로 뒤집힌다', () => {
  assert.deepEqual(scope('deploy'), {
    updates: [{ commit: 'b', update: 5 }, { commit: 'a', update: 10 }], final: 'a', done: 15,
  });
});

test('빌드부터 세우면 나중 커밋이 남는다', () => {
  assert.deepEqual(scope('workflow'), {
    updates: [{ commit: 'a', update: 8 }, { commit: 'b', update: 16 }], final: 'b', done: 21,
  });
});

test('기본값은 기다리던 실행을 취소하고 새 실행만 남긴다', () => {
  const runs = ['a', 'b', 'c'].map((commit, i) => ({ commit, pushed: i * 2 }));
  assert.deepEqual(waitSingle({ runs, minutes: 13 }), {
    started: [{ commit: 'a', at: 0 }, { commit: 'c', at: 13 }], canceled: ['b'],
  });
});

test('고친 쿠폰은 3만 원부터 깎고, 고치기 전에는 만 원도 깎는다', () => {
  assert.deepEqual([10_000, 29_999, 30_000].map(after), [0, 0, 5_000]);
  assert.equal(before(10_000), 5_000);
});

// 조회식이 바뀌면 답하지 않는다. 식이 실제 응답에서 고르는 값은 이 시험이 보지 않는다.
const FAKE_AWS = `#!/bin/bash
query=
for ((i = 1; i <= $#; i++)); do [ "\${!i}" = --query ] && { next=$((i + 1)); query=\${!next}; }; done
case "$2" in
  update-service) [ "$query" = "service.deployments[?status=='PRIMARY'].id" ] || exit 9 ;;
  describe-services) [ "$query" = "services[0].deployments[?status=='PRIMARY'].id" ] || exit 9 ;;
esac
case "$2" in
  update-service) echo "$MINE"; exit "\${UPDATE_CODE:-0}" ;;
  wait) exit "$WAIT_CODE" ;;
  describe-services) echo "$FOUND"; exit "\${DESCRIBE_CODE:-0}" ;;
esac
`;

const verify = async (env) => {
  const dir = await mkdtemp(join(tmpdir(), 'containers-image-version-'));
  try {
    await writeFile(join(dir, 'aws'), FAKE_AWS);
    await chmod(join(dir, 'aws'), 0o755);
    const options = { env: { PATH: `${dir}:${process.env.PATH}`, TASK: 'coupon-api:42', MINE: 'ecs-svc/2', WAIT_CODE: '0', ...env } };
    return await new Promise((done) => {
      execFile('bash', [join(import.meta.dirname, 'verify-deploy.sh')], options, (error) => done(error?.code ?? 0));
    });
  } finally {
    await rm(dir, { recursive: true });
  }
};

test('내 배포가 남아 있을 때만 성공한다', async () => {
  assert.equal(await verify({ FOUND: 'ecs-svc/2' }), 0);
  assert.equal(await verify({ FOUND: 'ecs-svc/1' }), 1);
});

test('기다리다 시간이 지나면 기다리는 명령의 코드로 실패한다', async () => {
  assert.equal(await verify({ FOUND: 'ecs-svc/2', WAIT_CODE: '255' }), 255);
});

test('배포를 요청하거나 조회하지 못하면 성공으로 끝나지 않는다', async () => {
  assert.equal(await verify({ FOUND: 'ecs-svc/2', UPDATE_CODE: '254' }), 254);
  assert.equal(await verify({ FOUND: 'ecs-svc/2', DESCRIBE_CODE: '254' }), 254);
});

const LAB_FUNCTIONS = join(import.meta.dirname, 'check.sh');
const check = (script) => new Promise((done) => {
  execFile('bash', ['-c', `set -euo pipefail; . "${LAB_FUNCTIONS}"; ${script}`], (error, stdout) => done({ code: error?.code ?? 0, stdout }));
});

test('요청이 실패하거나 할인이 예상과 다르면 줄을 출력하지 않고 멈춘다', async () => {
  assert.deepEqual(await check("answer() { echo 5000; }; row 이름 sha256:0123456789abcdef 5000 answer"), { code: 0, stdout: '이름\tsha256:0123456789ab\t5000\n' });
  assert.deepEqual(await check('answer() { return 7; }; row 이름 sha256:0 5000 answer; echo 계속'), { code: 7, stdout: '' });
  assert.deepEqual(await check('answer() { echo 0; }; row 이름 sha256:0 5000 answer; echo 계속'), { code: 1, stdout: '' });
});

test('내용이 다이제스트와 다르면 받지 않는다', async () => {
  const request = async () => new Response('바뀐 내용');
  const registry = createRegistry({ base: 'http://registry', request });
  await assert.rejects(registry.pullBlob('coupon-api', digestOf(Buffer.from('원래 내용')), new PassThrough().resume()), /다이제스트와 다름/);
});
