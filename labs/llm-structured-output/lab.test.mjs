// 표를 다시 세고, 원고의 확인 코드와 다시 묻는 코드를 같은 답 20개로 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { REPLIES, T1 } from './scenes.mjs';

const ORDER = /\d{8}-\d{6}/g;
const idsIn = (ask) => ask.match(ORDER) ?? [];
const book = openChapter('llm/04-structured-output');
const { read } = await book.evaluate('멈춘 까닭부터 뜻까지', {}, ['read']);

test('표: 방법마다 통과한 답', () => {
  assert.equal(REPLIES.length, 20);
  assert.deepEqual(book.experimentRows(0), T1());
});

test('원고의 코드: 모양이 강제된 답이면 좋은 것은 모두 통과하고 종류만 틀린 하나가 남는다', () => {
  const clean = REPLIES.filter(({ reply }) => reply.startsWith('{') && reply.endsWith('}') && reply.indexOf('}') === reply.length - 1);
  const passed = clean.filter((one) => read({ ...one, ids: idsIn(one.ask) }).ok);
  assert.ok(clean.filter((one) => one.good).every((one) => passed.includes(one)));
  assert.equal(passed.filter((one) => !one.good).length, 1);
});

test('원고의 코드: 까닭을 가려 말한다', () => {
  const why = (one) => read({ stop: 'end', ids: [], ...one }).why;
  assert.equal(why({ stop: 'length', reply: '{"kind"' }), '잘림');
  assert.equal(why({ reply: '네! {}' }), 'JSON 아님');
  assert.equal(why({ reply: 'null' }), '모양');
  assert.equal(why({ reply: '{"kind":"택배","urgent":false,"orderId":null}' }), '모양');
  assert.equal(why({ reply: '{"kind":"배송","urgent":false,"orderId":7}' }), '모양');
  assert.equal(why({ reply: '{"kind":"배송","urgent":false,"orderId":""}' }), '문의에 없는 번호');
  assert.equal(why({ reply: '{"kind":"배송","urgent":false,"orderId":"20261228-000101"}' }), '문의에 없는 번호');
});

test('원고의 코드: 까닭을 알려 한 번만 다시 묻고 사람에게 넘긴다', async () => {
  const { sort } = await book.evaluate('한 번만 다시 묻기', { read }, ['sort']);
  const good = { stop: 'end', reply: '{"kind":"배송","urgent":false,"orderId":null}' };
  const bad = { stop: 'end', reply: '네!' };
  const run = async (replies) => {
    const whys = [];
    const value = await sort('언제 와요', [], async (ask, why) => { whys.push(why); return replies[whys.length - 1]; });
    return { value, whys };
  };
  assert.deepEqual((await run([good])).whys, [undefined]);
  const second = await run([bad, good]);
  assert.deepEqual(second.whys, [undefined, 'JSON 아님']);
  assert.equal(second.value.kind, '배송');
  const third = await run([bad, bad, good]);
  assert.equal(third.whys.length, 2);
  assert.equal(third.value.kind, '사람 확인');
  const broken = await sort('언제 와요', [], async () => { throw new Error('시간 초과'); });
  assert.equal(broken.kind, '사람 확인');
});
