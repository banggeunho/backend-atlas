// 원고의 표를 모형으로 다시 세고, 다시 하는 코드를 그대로 실행한다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { judge } from './model.mjs';

const book = openChapter('data-split/11-managed-options');
const { runTx } = await book.evaluate('충돌하면 처음부터 다시 하기', {}, ['runTx']);
const failWith = (code) => Object.assign(new Error(code), { code });

const fakeDb = () => {
  const sent = [];
  return { sent, query: async (text) => { sent.push(text); } };
};
const waits = () => {
  const slept = [];
  return { slept, sleep: async (ms) => { slept.push(ms); }, random: () => 0.5 };
};

test('표: 기본 키마다 쏠림과 읽는 구간', () => {
  const seen = ['inOrder', 'random', 'memberFirst', 'bucketFirst'].map(judge);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)),
    seen.map(({ hottest, list, recent }) => [`${hottest}%`, `${list}구간`, `${recent}구간`]));
});

test('원고의 코드: 부딪히면 처음부터 다시 하고, 다른 오류는 그대로 알린다', async () => {
  const [db, wait] = [fakeDb(), waits()];
  let tries = 0;
  const work = async () => {
    tries += 1;
    if (tries < 3) throw failWith('40001');
    return '저장';
  };
  assert.equal(await runTx(db, work, wait), '저장');
  assert.deepEqual(db.sent, ['BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK', 'BEGIN', 'COMMIT']);
  assert.deepEqual(wait.slept, [50, 50]);
  await assert.rejects(runTx(fakeDb(), async () => { throw failWith('23505'); }, waits()), { code: '23505' });
});

test('원고의 코드: 계속 부딪히면 네 번 다시 하고 그만둔다', async () => {
  const [db, wait] = [fakeDb(), waits()];
  await assert.rejects(runTx(db, async () => { throw failWith('40001'); }, wait), { code: '40001' });
  assert.equal(db.sent.filter((text) => text === 'BEGIN').length, 5);
  assert.equal(wait.slept.length, 4);
});

test('원고의 코드: 커밋할 때 실패해도 다시 한다', async () => {
  let commits = 0;
  const db = { query: async (text) => {
    if (text !== 'COMMIT') return;
    commits += 1;
    if (commits === 1) throw failWith('40001');
  } };
  assert.equal(await runTx(db, async () => 1, waits()), 1);
  assert.equal(commits, 2);
});

test('원고의 코드: 되돌리지 못한 연결로는 다시 하지 않고 처음 오류를 알린다', async () => {
  const wait = waits();
  const db = { query: async (text) => { if (text === 'ROLLBACK') throw new Error('연결이 끊김'); } };
  await assert.rejects(runTx(db, async () => { throw failWith('40001'); }, wait), { code: '40001' });
  assert.deepEqual(wait.slept, []);
});
