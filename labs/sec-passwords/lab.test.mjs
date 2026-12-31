// 표는 run.sh로 잰 값과 견주고, 원고의 코드는 그대로 돌린다.
import assert from 'node:assert/strict';
import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, measured } from './rows.mjs';

const book = openChapter('security/04-passwords');
const slow = promisify(argon2);
const sha = (text) => createHash('sha256').update(text).digest('hex');
const tools = await book.evaluate('비용과 솔트를 함께 적는 해시', { slow, sha, randomBytes, timingSafeEqual }, ['make', 'check', 'rule', 'hash']);
const { login } = await book.evaluate('로그인하면서 새 해시로 바꾸기', {}, ['login']);

test('표: 잰 값과 같다', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
  assert.ok(measured.costMs.argon2id / measured.costMs.sha256 > 10_000);
  assert.equal(Math.round(measured.costMs.argon2id * 40 / 10) / 100, 0.45);
});

const store = (saved) => {
  const row = { id: 7, saved };
  return {
    row,
    find: async (email) => (email === '있음' ? row : undefined),
    replace: async (id, old, next) => { if (row.saved !== old) return false; row.saved = next; return true; },
  };
};

test('원고의 코드: 옛 비용으로 확인하고, 로그인하면 새 비용으로 바뀐다', async () => {
  const salt = randomBytes(16);
  const cost = { memory: 7168, passes: 5, parallelism: 1 };
  const users = store({ v: 1, ...cost, salt, sum: await tools.hash('맞는 값', salt, cost) });
  const all = { ...tools, users, fake: await tools.make('아무 값') };
  assert.equal(await login('있음', '틀린 값', all), null);
  assert.equal(users.row.saved.v, 1);
  assert.equal((await login('있음', '맞는 값', all)).id, 7);
  assert.deepEqual([users.row.saved.v, users.row.saved.memory], [2, 19456]);
  assert.equal((await login('있음', '맞는 값', all)).id, 7);
});

test('원고의 코드: 없는 손님도 해시를 한 번 계산한다', async () => {
  let count = 0;
  const check = (...args) => { count += 1; return tools.check(...args); };
  const all = { ...tools, check, users: store(null), fake: await tools.make('아무 값') };
  assert.equal(await login('없음', '아무 값', all), null);
  assert.equal(count, 1);
});

test('옛 해시를 감싸도 원래 비밀번호로 로그인하고, 그때 새 방식으로 바뀐다', async () => {
  const users = store(await tools.make(sha('옛 비밀번호'), true));
  const all = { ...tools, users, fake: await tools.make('아무 값') };
  assert.equal(await login('있음', '다른 비밀번호', all), null);
  assert.equal(users.row.saved.wrapped, true);
  assert.equal((await login('있음', '옛 비밀번호', all)).id, 7);
  assert.equal(users.row.saved.wrapped, false);
  assert.equal((await login('있음', '옛 비밀번호', all)).id, 7);
});

test('확인하는 사이 비밀번호가 바뀌면 옛 비밀번호로 들어오지 못한다', async () => {
  const users = store(await tools.make(sha('옛 비밀번호'), true));
  const changed = await tools.make('새 비밀번호');
  const check = async (text, saved) => {
    const ok = await tools.check(text, saved);
    users.row.saved = changed;
    return ok;
  };
  assert.equal(await login('있음', '옛 비밀번호', { ...tools, check, users, fake: changed }), null);
  assert.equal(users.row.saved, changed);
});
