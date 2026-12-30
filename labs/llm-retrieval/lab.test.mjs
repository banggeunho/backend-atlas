// 자르는 방법과 넣는 수를 다시 재고, 원고의 자르기와 구절 확인을 같은 도움말로 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { ASKS, MANUAL } from '../llm-common/manual.mjs';
import { CUTS, search, T1, T2 } from './scenes.mjs';

const book = openChapter('llm/06-retrieval');

test('표: 자르는 방법', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 넣는 조각의 수', () => assert.deepEqual(book.experimentRows(1), T2()));
test('자료: 답이 도움말의 그 항목에 있다', () => {
  assert.equal(ASKS.length, 20);
  for (const { title, answer } of ASKS) assert.ok(CUTS['제목 아래를 통째로'].some((text) => text.startsWith(`[${title}]`) && text.includes(answer)), answer);
});

test('원고의 코드: 실험과 같은 조각을 만든다', async () => {
  const { cut } = await book.evaluate('제목을 붙여 자르기', {}, ['cut']);
  const pieces = cut({ id: 'help', text: MANUAL });
  assert.deepEqual(pieces.map((one) => one.text), CUTS['제목 아래를 통째로']);
  assert.equal(new Set(pieces.map((one) => one.id)).size, 12);
  assert.ok(search(pieces.map((one) => one.text), ASKS[0].ask, 1)[0].text.startsWith('[신발 반품]'));
});

test('원고의 코드: 없는 구절, 다른 조각의 구절, 빈 근거는 통과하지 못한다', async () => {
  const { grounded } = await book.evaluate('옮긴 구절이 있는지 확인', {}, ['grounded']);
  const pieces = [{ id: 'a', text: '[신발 반품] 받은 날부터 7일 안에\n신청할 수 있습니다.' }, { id: 'b', text: '[배송비] 3,000원입니다.' }];
  const ask = (...quotes) => grounded({ quotes }, pieces);
  assert.equal(ask({ id: 'a', text: '받은 날부터 7일 안에 신청할 수 있습니다.' }), true);
  assert.equal(ask({ id: 'a', text: '받은 날부터 30일 안에 신청할 수 있습니다.' }), false);
  // 원문의 일부만 떼면 14일이 4일로 보일 수 있다.
  assert.equal(ask({ id: 'a', text: '일 안에 신청할 수 있습니다.' }), false);
  assert.equal(ask({ id: 'b', text: '받은 날부터 7일 안에 신청할 수 있습니다.' }), false);
  assert.equal(ask({ id: 'z', text: '받은 날부터 7일 안에 신청할 수 있습니다.' }), false);
  assert.equal(ask({ id: 'a', text: '' }), false);
  assert.equal(ask(), false);
  for (const reply of [{}, { quotes: 'a' }, { quotes: [null] }, { quotes: [{ id: 'a' }] }]) assert.equal(grounded(reply, pieces), false);
});

test('원고의 말: “돈 언제 받아요”는 낱말로 환불 시기를 찾지 못한다', () => {
  assert.deepEqual(search(CUTS['제목 아래를 통째로'], '돈 언제 받아요', 3).filter(({ text }) => text.startsWith('[환불 시기]')), []);
});
