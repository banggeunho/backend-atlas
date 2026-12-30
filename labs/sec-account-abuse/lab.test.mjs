// 두 표를 계산 모형으로 다시 만들고, 씨앗을 바꿔도 같은 결론인지 본다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { makeDay, outcome, signals, T1, T2 } from './model.mjs';

const book = openChapter('security/15-account-abuse');

test('표: 다섯 규칙', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 알아챌 수 있는 숫자', () => assert.deepEqual(book.experimentRows(1), T2()));

test('씨앗을 바꿔도 결론이 같다', () => {
  for (const seed of [1, 2, 3]) {
    const day = makeDay(seed);
    const [free, tight, extra] = [{}, { address: 2 }, { extra: true }].map((rule) => outcome(day, rule));
    assert.equal(outcome(day, { account: 5 }).taken, free.taken);
    assert.ok(tight.taken > free.taken * 0.4 && tight.blocked > 15_000);
    assert.ok(extra.taken < free.taken * 0.1 && extra.blocked === 0);
    const { usual, now } = signals(day);
    assert.ok(usual < 0.15 && now > 0.75);
  }
});

test('원고의 코드: 낯선 기기에는 늘 더 묻고 비율로는 알아채기만 한다', async () => {
  const { isOdd, next } = await book.evaluate('비율로 알아채고 낯선 기기에 묻기', {}, ['isOdd', 'next']);
  assert.equal(isOdd({ failed: 80, total: 100 }, 0.13), true);
  assert.equal(isOdd({ failed: 3, total: 4 }, 0.13), false);
  assert.equal(isOdd({ failed: 20, total: 100 }, 0.13), false);
  const login = { passwordOk: true, leaked: false, knownDevice: false };
  assert.deepEqual([next(login), next({ ...login, knownDevice: true }), next({ ...login, knownDevice: true, wantsExtra: true })], ['한 번 더 확인', '들어감', '한 번 더 확인']);
  assert.equal(next({ ...login, passwordOk: false }), '틀림');
  assert.equal(next({ ...login, leaked: true }), '확인하고 비밀번호 바꾸기');
});

test('원고의 코드: 앞 다섯 글자만 보내고 나머지는 우리가 견준다', async () => {
  const { isLeaked } = await book.evaluate('비밀번호를 보내지 않고 물어보기', { createHash }, ['isLeaked']);
  const hash = createHash('sha1').update('password').digest('hex').toUpperCase();
  const asked = [];
  const answer = (count) => async (head) => { asked.push(head); return `${'0'.repeat(35)}:0\r\n${hash.slice(5)}:${count}`; };
  assert.equal(await isLeaked('password', answer(9)), true);
  assert.equal(await isLeaked('password', answer(0)), false);
  assert.equal(await isLeaked('다른 비밀번호', answer(9)), false);
  assert.ok(asked.every((head) => head.length === 5));
});
