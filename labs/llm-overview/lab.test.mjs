// 표를 다시 재고, 원고의 두 코드가 말한 대로 도는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './scenes.mjs';

const book = openChapter('llm/00-overview');

test('표: 하나씩 뺐을 때', async () => assert.deepEqual(book.experimentRows(0), await T1()));

test('원고의 코드: 시연은 나온 글을 그대로 내보내고, 멈추면 오류가 난다', async () => {
  const { demo } = await book.evaluate('시연에서 돌린 코드', {}, ['demo']);
  const seen = [];
  const llm = { write: async (...sent) => { seen.push(sent); return { text: '30일 안에 됩니다.' }; } };
  assert.equal(await demo('반품은요?', ['7일 안'], llm), '30일 안에 됩니다.');
  assert.deepEqual(seen, [['손님의 문의에 답해 줘.', '7일 안\n반품은요?']]);
  await assert.rejects(demo('반품은요?', [], { write: async () => { throw new Error('멈춤'); } }), /멈춤/);
});

test('원고의 코드: 끊긴 답도 남고, 문의와 답의 글은 남지 않는다', async () => {
  const { record } = await book.evaluate('답 하나에 남기는 것', {}, ['record']);
  const sent = { at: 1000, user: 'u1', feature: '문의', promptVersion: 'p7', model: 'm2', docs: [{ id: 'help#1', text: '7일' }], text: '제 이름은 김OO' };
  assert.deepEqual(record('a1', sent, null, '끊김'), { id: 'a1', at: 1000, user: 'u1', feature: '문의', prompt: 'p7', model: 'm2', docs: ['help#1'], tokens: null, end: '끊김' });
  const kept = JSON.stringify(record('a2', sent, { text: '김OO님', tokens: 120 }, '답함'));
  assert.ok(!kept.includes('김OO') && kept.includes('120'));
});

test('인용이 정확해도 답이 틀릴 수 있다', async () => {
  const { grounded } = await openChapter('llm/06-retrieval').evaluate('옮긴 구절이 있는지 확인', {}, ['grounded']);
  const docs = [{ id: 'help#1', text: '받은 날부터 7일 안에 신청할 수 있습니다.' }];
  const wrong = { text: '30일 안에 됩니다.', quotes: [{ id: 'help#1', text: docs[0].text }] };
  assert.equal(grounded(wrong, docs), true);
});
