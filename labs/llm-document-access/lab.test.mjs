// 두 모형을 다시 돌리고, 원고의 범위 찾기와 마지막 확인을 작은 창고로 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('llm/07-document-access');

test('표: 거르는 자리', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 사본을 맞추는 간격', () => assert.deepEqual(book.experimentRows(1), T2()));

const PIECES = [
  { docId: 'help', rule: { kind: 'public' } },
  { docId: 'kim', rule: { kind: 'owner', owner: 'kim' } },
  { docId: 'lee', rule: { kind: 'owner', owner: 'lee' } },
  { docId: 'team', rule: { kind: 'team', id: 't1' } },
  { docId: 'lost', rule: null },
];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const index = { search: ({ anyOf, top }) => PIECES.filter((one) => anyOf.some((rule) => same(rule, one.rule))).slice(0, top) };

test('원고의 코드: 모두의 것과 내 것만 찾고, 로그인이 없으면 멈춘다', async () => {
  const { findFor } = await book.evaluate('볼 수 있는 범위에서 찾기', { Error }, ['findFor']);
  const ids = (who) => findFor(who, '환불', index).map((one) => one.docId);
  assert.deepEqual(ids({ id: 'kim' }), ['help', 'kim']);
  assert.deepEqual(ids({ id: 'lee', teams: ['t1'] }), ['help', 'lee', 'team']);
  assert.throws(() => ids(undefined), /로그인/);
  assert.throws(() => ids({}), /로그인/);
});

test('원고의 코드: 원본에서 거둔 문서를 빼고, 확인이 실패하면 보내지 않는다', async () => {
  const { recheck } = await book.evaluate('보내기 직전의 확인', {}, ['recheck']);
  const pieces = [{ docId: 'a', version: 1 }, { docId: 'b', version: 1 }, { docId: 'a', version: 2 }];
  // a는 2판으로 고쳐졌다. 1판의 조각은 권한이 있어도 보내지 않는다.
  const kept = await recheck({ id: 'kim' }, pieces, { readable: async (who, ids) => { assert.deepEqual(ids, ['a', 'b']); return [{ docId: 'a', version: 2 }]; } });
  assert.deepEqual(kept, [pieces[2]]);
  await assert.rejects(recheck({ id: 'kim' }, pieces, { readable: async () => { throw new Error('끊김'); } }));
});
