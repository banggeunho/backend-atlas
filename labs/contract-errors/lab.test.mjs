// 표를 다시 세고, 원고의 두 코드가 모르는 오류를 감추고 이름을 지키는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './scenes.mjs';

const book = openChapter('api-contract/09-errors');

test('표: 답의 모양과 받는 쪽의 일', () => assert.deepEqual(book.experimentRows(0), T1()));

test('원고의 코드: 됐는지 모르면 다시 해도 될 때만 다시 한다', async () => {
  const { act } = await book.evaluate('답을 보고 할 일을 정하기', {}, ['act']);
  assert.deepEqual([201, 400, 409, 429, 500, 503].map((status) => act({ status, safe: false })), ['끝', '멈춤', '멈춤', '다시', '확인', '확인']);
  assert.equal(act({ status: 500, safe: true }), '다시');
});

test('원고의 코드: 표에 없는 오류의 글은 나가지 않는다', async () => {
  const { problem } = await book.evaluate('약속한 오류만 내보내기', {}, ['problem']);
  const known = problem({ code: 'OUT_OF_STOCK', more: { left: 2, status: 200, code: 'X' } }, 'r-1');
  assert.deepEqual(known, { left: 2, status: 409, code: 'OUT_OF_STOCK', type: 'https://api.shop.example/errors/OUT_OF_STOCK', title: '재고가 모자랍니다', requestId: 'r-1' });
  for (const error of [Object.assign(new Error('member_email_key'), { code: '23505', more: { sql: 'SELECT' } }), new Error('10.0.0.3'), { code: 'toString' }]) {
    const out = problem(error, 'r-2');
    assert.deepEqual([out.status, out.code, out.requestId], [500, 'UNKNOWN', 'r-2']);
    assert.ok(!/member|10\.0|SELECT/.test(JSON.stringify(out)));
  }
});
