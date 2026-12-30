// 원고의 정책과 코드를 PostgreSQL에서 그대로 실행해 표와 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('security/09-ownership');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-sec-owner' }); });
after(() => lab?.stop());
const scene = (name) => lab.run('sec-ownership/scenes.mjs', name);
const word = (n) => (n === '오류' ? n : `${n.toLocaleString('en')}줄`);
const rowsOf = (index) => book.experimentRows(index).map((row) => row[1]);

test('표: 정책과 접속한 사용자', async () => {
  const got = await scene('rules');
  assert.deepEqual(rowsOf(0), [...got.before, got.mine, got.unset, got.asOwner, got.forced, got.superuser].map(word));
  assert.deepEqual([got.indexed, got.active], [true, true]);
  assert.equal(got.moved, '42501');
});

test('표: 돌려 쓰는 연결에 남은 판매자', async () => {
  const got = await scene('pool');
  assert.equal(got.local[0], 300);
  assert.deepEqual([got.local[1], got.broken], ['22P02', '22P02']);
  assert.deepEqual(rowsOf(1), [`${word(got.kept.n)}, 판매자 ${got.kept.sellers}의 것`, '오류', '오류']);
  assert.deepEqual(got.back, got.kept);
});

test('원고의 코드: 되돌리지 못한 연결은 버리고 처음 오류를 알린다', async () => {
  const { asSeller } = await book.evaluate('요청마다 판매자를 정하고 돌려주기', {}, ['asSeller']);
  const poolOf = (rollback) => {
    const pool = { released: undefined };
    const query = async (sql) => { if (sql === 'ROLLBACK') await rollback(); };
    pool.connect = async () => ({ query, release: (broken) => { pool.released = broken; } });
    return pool;
  };
  const fail = async () => { throw new Error('처음 오류'); };
  const [dead, fine] = [poolOf(async () => { throw new Error('끊김'); }), poolOf(async () => {})];
  await assert.rejects(asSeller(dead, 7, fail), /처음 오류/);
  await assert.rejects(asSeller(fine, 7, fail), /처음 오류/);
  assert.deepEqual([dead.released, fine.released], [true, false]);
});
