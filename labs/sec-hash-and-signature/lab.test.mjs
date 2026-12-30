// 표의 "통과"와 "걸림"을 실제 해시, HMAC, 서명으로 확인한다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign, timingSafeEqual, verify } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { events, file, joins, names, ways } from './model.mjs';

const book = openChapter('security/01-hash-and-signature');
const { pack, tagOf, same } = await book.evaluate('값을 헷갈리지 않게 붙이고 견주기', { createHmac, timingSafeEqual }, ['pack', 'tagOf', 'same']);
const rowsOf = (index) => book.experimentRows(index).map((row) => row.slice(1));

test('표: 일어난 일과 세 가지 확인', () => {
  const rows = events.map((event) => Object.values(ways).map((way) => (event(way) ? '통과' : '걸림')));
  assert.deepEqual(rowsOf(0), rows);
});

test('표: 붙이는 방법과 서명할 글자', () => {
  const all = [joins.glued, joins.comma, (one) => pack([one.seller, one.amount])].map(names);
  const word = (yes) => (yes ? '같은 글자' : '다른 글자');
  assert.deepEqual(rowsOf(1), all.map(({ digits, commas }) => [word(digits), word(commas)]));
});

test('원고의 코드: 아는 키로 만든 서명만 읽는다', async () => {
  const { seal, open } = await book.evaluate('서명을 확인하고 나서 읽기', { sign, verify }, ['seal', 'open']);
  const [mine, other] = [generateKeyPairSync('ed25519'), generateKeyPairSync('ed25519')];
  const keys = new Map([['2026', mine.publicKey]]);
  assert.equal(open(file, { id: '2026', value: seal(file, mine.privateKey) }, keys), String(file));
  assert.throws(() => open(file, { id: '2026', value: seal(file, other.privateKey) }, keys), /서명이 다름/);
  assert.throws(() => open(file, { id: '없음', value: seal(file, mine.privateKey) }, keys), /모르는 키/);
});

test('원고의 코드: 길이가 달라도 오류 없이 다르다고 답한다', () => {
  const tag = tagOf('비밀', ['12', 3400]);
  assert.equal(same(tag, tagOf('비밀', ['12', '3400'])), true);
  assert.equal(same(tag, tagOf('비밀', ['123', '400'])), false);
  assert.equal(same(tag, tag.subarray(1)), false);
});
