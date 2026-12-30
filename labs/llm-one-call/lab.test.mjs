// 토큰 수와 뽑힌 횟수를 다시 재고, 원고의 코드가 같은 비율로 고르는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { tokens } from '../llm-common/tokens.mjs';
import { chances, SCORES, T1, T2 } from './scenes.mjs';

const book = openChapter('llm/02-one-call');

test('표: 토큰 수', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 온도와 뽑힌 답', () => assert.deepEqual(book.experimentRows(1), T2()));

test('원고의 코드: 온도에 따른 확률대로 고른다', async () => {
  const { pick } = await book.evaluate('다음 조각을 고르는 방법', {}, ['pick']);
  const random = seeded(3);
  const scores = Object.entries(SCORES);
  const picked = Array.from({ length: 20000 }, () => pick(scores, 0.7, random));
  const share = picked.filter((word) => word === '일주일').length / picked.length;
  assert.ok(Math.abs(share - chances(SCORES, 0.7)['일주일']) < 0.01);
});

test('원고의 코드: 새 대화부터 한도까지만 남긴다', async () => {
  const { fit } = await book.evaluate('한도 안에 넣기', {}, ['fit']);
  const turns = Array.from({ length: 6 }, (_, i) => ({ id: i, text: `${i}번째로 나눈 이야기입니다.` }));
  const one = tokens(turns[0].text);
  const kept = fit(turns, one * 3, tokens);
  assert.deepEqual(kept.map((turn) => turn.id), [3, 4, 5]);
  assert.deepEqual(fit(turns, 0, tokens), []);
});

test('그림: 대화가 길어질 때의 토큰', () => {
  const sent = (n) => 1000 + (n - 1) * 300;
  const sum = (n) => Array.from({ length: n }, (_, i) => sent(i + 1)).reduce((a, b) => a + b);
  const all = JSON.stringify(book.chapter);
  for (const n of [5, 10, 20]) for (const value of [sent(n), sum(n)]) assert.ok(all.includes(value.toLocaleString('en-US')), `${n}: ${value}`);
});

test('원고의 코드: 온도가 0이거나 아주 낮으면 점수가 가장 높은 것을 고른다', async () => {
  const { pick } = await book.evaluate('다음 조각을 고르는 방법', {}, ['pick']);
  const scores = Object.entries(SCORES);
  for (const heat of [0, 0.001]) assert.equal(pick(scores, heat, () => 0.999), '7일');
});
